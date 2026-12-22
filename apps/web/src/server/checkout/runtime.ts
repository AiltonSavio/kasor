import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@kasor/sdk";
import { address, getTransactionDecoder } from "@solana/kit";
import { NETWORK, NETWORKS, type Network, serverRpcUrl } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { quoteBuy, quoteSwap, swapsOn, swapTransaction } from "@/lib/tokenSwap";
import { type CoinGecko, coinGeckoKeys, createCoinGecko } from "@/server/coingecko";
import { readDepositQuote } from "@/server/depositQuote";
import { jsonRpc } from "@/server/purchases/clients";
import { PACK_TEMPLATES, purchaseStore } from "@/server/purchases/runtime";
import { stuckOf } from "@/server/purchases/service";
import { effectiveHold, HOLD_MS, type PurchaseStore } from "@/server/purchases/store";
import { READ_TX } from "@/server/readTx";
import { openCommunity } from "@/server/tokenPack/community";
import { tokenPayability } from "@/server/tokenPack/payable";
import { packsOnSale, tokenCoinGecko } from "@/server/tokenPack/runtime";
import { vaultApi } from "@/server/vaultApi";
import { cardNamed } from "../cardData";
import { cycle } from "../originWork";
import { laneOutcomes, splitPurchase } from "../packSplit/sales";
import { currentPacks } from "../packs";
import { fundedRecords } from "../rooms/runtime";
import { gameSales } from "../rooms/sales";
import { runningSaleAllowance } from "../saleAllowanceRuntime";
import { type CheckoutApp, readAppsFile } from "./apps";
import { createDemoRoutes } from "./demo";
import { newestPull } from "./gameSale";
import { settleAttempt } from "./issuedTransaction";
import { solCheck } from "./issueFunds";
import { operatorReply } from "./operator";
import { payoutFromTransaction, payoutReply } from "./payouts";
import { recordReply } from "./record";
import { CHECKOUT_OFF } from "./refusal";
import {
  CARD_ORIGIN_PATH,
  type ChainAttempts,
  type CheckoutPurchase,
  type CheckoutSwaps,
  createCheckoutRoutes,
} from "./routes";
import { saleFromTransaction, swapFromTransaction } from "./sale";
import { saleIssuer } from "./saleIssue";
import { type CheckoutStore, openCheckoutStore } from "./store";

/**
 * Collector Crypt's buyback payer per network: the gacha's fee payer, which co-signs a held Card's sale and pays its
 * USDC (devnet: every sale since 2026-11). Mainnet's is read from three finalized buybacks by other wallets
 * (2026-12-16), each paid from the gacha wallet's USDC account `D9CE…uzQZk`:
 * `2vZSz1FBEVRuMey9To7c1PFYue7KeFdT7NxhQNVKKVYPoxVaDANUasEZvN2zgCqrypUWSGV35LF2aLi3cnEEEfJU`,
 * `V7B2D57YMdcVQfsSUBUaPf7fBSZ37Y4HNByrD6rak9rXduh3Vf6TUxAZvPj7G1e9x1d8yKMWD85FFUCNxXY2mDD`,
 * `GtYPPosSZBAx1fE9LQ8h14VM86m4WVgk8FudWJZsi6Fi1hfJy49xzMetH8kMtCe6nuNQKHmL7bQpX8FhSQymFcY`
 * (test/fixtures/mainnet-pack-cycles.json).
 */
export const BUYBACK_PAYERS: Record<Network, readonly string[]> = {
  devnet: [PACK_TEMPLATES.devnet.feePayer],
  mainnet: [PACK_TEMPLATES.mainnet.feePayer],
};

const APPS_CHECK_MS = 5000;
const PAYABILITY_EVERY_MS = 10 * 60_000;

const KEY = Symbol.for("kasor.checkout");
type Running = {
  community?: ReturnType<typeof openCommunity>;
  routes?: ReturnType<typeof createCheckoutRoutes>;
  store?: CheckoutStore;
  readTransaction?: (signature: string) => Promise<unknown>;
  off?: string;
};
const slot = globalThis as unknown as { [KEY]?: Running };

/** The registry, read again when its file changes: an app is added by editing the file, without a restart. */
function appsFrom(file: string): () => CheckoutApp[] {
  let held: { apps: CheckoutApp[]; mtime: number; checkedAt: number } | undefined;
  return () => {
    const at = Date.now();
    if (held && at - held.checkedAt < APPS_CHECK_MS) return held.apps;
    try {
      const mtime = statSync(file).mtimeMs;
      if (!held || held.mtime !== mtime) held = { apps: readAppsFile(file), mtime, checkedAt: at };
      else held.checkedAt = at;
    } catch (error) {
      console.error(
        JSON.stringify({ level: "error", msg: "checkout-apps-unreadable", error: String(error) }),
      );
      if (!held) return [];
    }
    return held?.apps ?? [];
  };
}

type Rpc = ReturnType<typeof jsonRpc>;
type StatusAnswer = { value: ({ confirmationStatus: string | null; err: unknown } | null)[] };

/** Where a signed sale or swap stands, read through the server's RPC. */
export function chainAttempts(rpc: Rpc): ChainAttempts {
  return {
    attempt: (signature, validUntil) =>
      settleAttempt(signature, validUntil, {
        status: async (sig) =>
          (await rpc<StatusAnswer>("getSignatureStatuses", [[sig], { searchTransactionHistory: true }]))
            .value[0] ?? null,
        finalizedHeight: async () =>
          BigInt(await rpc<number>("getBlockHeight", [{ commitment: "finalized" }])),
      }),
    blockHeight: async () => BigInt(await rpc<number>("getBlockHeight", [{ commitment: "confirmed" }])),
  };
}

/** Jupiter's swap of a sale into its token, sent and read through the server's RPC. */
function jupiterSwaps(rpc: Rpc, env: NodeJS.ProcessEnv): CheckoutSwaps {
  const sol = solCheck(rpc);
  const issueSale = saleIssuer({
    sol,
    network: NETWORK,
    rpc,
    saleTable: env.SALE_LOOKUP_TABLE,
    salePaused: (price) => runningSaleAllowance(env).pauses(price),
    buybackQuote: async (seller, card) => {
      const res = await vaultApi()("/api/buyback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerAddress: seller, nftAddress: card, sellerProgram: "kasor" }),
        signal: AbortSignal.timeout(20_000),
      });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    },
  });
  return {
    sol,
    saleOnly: !swapsOn(NETWORK),
    issueSale,
    knownNonCore: issueSale.knownNonCore,
    async balance(wallet) {
      const [ata] = await findAssociatedTokenPda({
        owner: address(wallet),
        mint: address(NETWORKS[NETWORK].usdcMint),
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      });
      const result = await rpc<{ value: { amount: string } }>("getTokenAccountBalance", [
        ata,
        { commitment: "confirmed" },
      ]);
      return BigInt(result.value.amount);
    },
    async issue({ wallet, mint, usdc }) {
      const quote = await quoteBuy({ outputMint: mint, usdc });
      const built = await swapTransaction(quote, address(wallet));
      const { messageBytes } = getTransactionDecoder().decode(built.transaction);
      const fee = await rpc<{ value: number | null }>("getFeeForMessage", [
        Buffer.from(messageBytes).toString("base64"),
        { commitment: "confirmed" },
      ]);
      if (fee.value === null || !Number.isSafeInteger(fee.value) || fee.value < 0)
        throw new Error("Network fee unavailable");
      return {
        feeLamports: fee.value,
        transaction: built.transaction,
        validUntil: built.lastValidBlockHeight,
        outAmount: quote.outAmount,
        minOut: quote.receiveMin,
        impact: quote.impact,
      };
    },
    async send(bytes) {
      await rpc("sendTransaction", [
        Buffer.from(bytes).toString("base64"),
        { encoding: "base64", maxRetries: 0 },
      ]);
    },
  };
}

/** A purchase as the checkout reads it from the purchase record. */
function checkoutPurchase(store: PurchaseStore | undefined, id: string): CheckoutPurchase | undefined {
  const p = store?.get(id);
  if (!p) return undefined;
  const stuck = stuckOf(p, Date.now());
  const card =
    p.card !== "none" && p.cardAddress && p.cardName && !p.resolution
      ? { address: p.cardAddress, name: p.cardName, imageUrl: p.cardImage }
      : null;
  return {
    wallet: p.wallet,
    packType: p.packType,
    price: p.price === null ? null : BigInt(p.price),
    payment: p.payment,
    delivered: p.card === "delivered" && !p.resolution,
    createdAt: p.createdAt,
    hold: effectiveHold(p, Date.now()),
    holdUntil: p.hold === "live" && p.handedAt !== null ? p.handedAt + HOLD_MS : undefined,
    signature: p.signature,
    card,
    pulled: { rarity: p.cardRarity ?? undefined, insuredValue: p.cardInsured ?? undefined },
    ...(stuck ? { stuck } : {}),
  };
}

/**
 * Where tokens are swapped (mainnet) and this server serves, every published page's token is checked every ten minutes
 * against its cheapest Pack: its owner sees since when it cannot pay, and the operator's alert hears the change.
 */
function watchPayability(community: ReturnType<typeof openCommunity>, env: NodeJS.ProcessEnv) {
  if (!swapsOn(NETWORK) || env.KASOR_MODE === "held" || !env.CHECKOUT_DB_FILE) return;
  const coingecko = tokenCoinGecko();
  if (!coingecko) {
    console.warn(JSON.stringify({ level: "warn", msg: "token-payability-off", reason: "no CoinGecko key" }));
    return;
  }
  const payability = tokenPayability({
    file: `${env.CHECKOUT_DB_FILE}.pages.payable.json`,
    now: Date.now,
    pages: community.livePages,
    // The list the checkout sells from (`packsOnSale`), read without a visitor's request.
    onSale: async () =>
      (await currentPacks({ requireStatus: true })).map(({ code, price }) => ({ code, price })),
    markets: (mints) => coingecko.markets(mints),
    quote: (ask) => quoteSwap(ask),
    alert: (line) => console.error(JSON.stringify(line)),
  });
  cycle(payability.check);
  setInterval(() => cycle(payability.check), PAYABILITY_EVERY_MS).unref();
  return payability;
}

const blockedBySetting = (env: NodeJS.ProcessEnv) =>
  env.TOKEN_PACK_DISABLED?.split(",")
    .map((v) => v.trim())
    .filter(Boolean) ?? [];

/** The checkout's routes on the Node server, beside the purchase record; undefined with the reason when it is off. */
export function checkoutRoutes(
  env: NodeJS.ProcessEnv = process.env,
): { routes: ReturnType<typeof createCheckoutRoutes> } | { off: string } {
  const running = slot[KEY];
  if (running?.routes) return { routes: running.routes };
  if (running?.off) return { off: running.off };
  const off = (why: string) => {
    slot[KEY] = { off: why };
    console.warn(JSON.stringify({ level: "warn", msg: "checkout-off", reason: why }));
    return { off: why };
  };
  if (!env.CHECKOUT_DB_FILE) return off("CHECKOUT_DB_FILE is not set");

  try {
    const store = openCheckoutStore({ file: env.CHECKOUT_DB_FILE, network: NETWORK });
    const rpc = jsonRpc(env.PURCHASE_RPC_URL ?? serverRpcUrl());
    const usdcMint = NETWORKS[NETWORK].usdcMint;
    const keys = coinGeckoKeys(env);
    let coingecko: CoinGecko | undefined;
    let community: Running["community"];
    let payability: ReturnType<typeof tokenPayability> | undefined;
    try {
      if (env.TOKEN_PACK_ORIGIN)
        community = openCommunity({
          rpc: NETWORK === "mainnet" ? jsonRpc(env.MAINNET_RPC_URL ?? serverRpcUrl()) : undefined,
          origins: env.TOKEN_PACK_ORIGIN.split(",").map((site) => new URL(site.trim()).origin),
          network: NETWORK,
          file: `${env.CHECKOUT_DB_FILE}.pages`,
          now: Date.now,
          store,
          blocked: () => [...blockedBySetting(env), ...store.blocked()],
          delivered: (id) => {
            const p = purchaseStore()?.get(id);
            return p?.card === "delivered" && p.payment === "paid" && !p.resolution && p.price !== null
              ? { price: BigInt(p.price), createdAt: p.createdAt }
              : undefined;
          },
          // The same rows the operator board pays from; the routes exist by the time a request asks.
          earnedBy: async (owner) =>
            (await routes.ownerRecord(owner)).reduce((sum, r) => sum + BigInt(r.share), 0n),
          unpayable: (mint) => payability?.unpayable(mint),
        });
      payability = community && watchPayability(community, env);
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          msg: "community-pages-off",
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    const routes = createCheckoutRoutes({
      pagesUnavailable: !!env.TOKEN_PACK_ORIGIN && !community,
      customized: (mint) => !!community?.current(mint),
      published: (id) => {
        const page = community?.published(id);
        if (page) return { revision: page.revision, mint: page.draft.mint, packs: page.draft.packs };
      },
      owedOwner: async (id) => community?.owedOwner(id),
      network: NETWORK,
      apps: env.CHECKOUT_APPS_FILE ? appsFrom(env.CHECKOUT_APPS_FILE) : () => [],
      store,
      now: Date.now,
      newId: () => randomBytes(16).toString("hex"),
      async purchaseOf(id) {
        if (id.startsWith("split:")) return splitPurchase(laneOutcomes(), id, cardNamed);
        if (!id.startsWith("room:")) return checkoutPurchase(purchaseStore(), id);
        const records = fundedRecords();
        return records && gameSales(records, store).purchaseOf(id);
      },
      async purchaseWithCard(card) {
        const id = purchaseStore()?.latestWithCard(card);
        const bought = id ? purchaseStore()?.get(id) : undefined;
        const pull = bought && {
          id: bought.id,
          at: bought.deliveredAt ?? bought.createdAt,
          slot: bought.deliveredSlot,
        };
        return newestPull(store, card, pull, async (slot) => {
          const seconds = await rpc("getBlockTime", [slot]).catch(() => null);
          return typeof seconds === "number" ? seconds * 1000 : undefined;
        });
      },
      readSale: async (signature) =>
        saleFromTransaction(await rpc("getTransaction", [signature, READ_TX]), usdcMint),
      readSwap: async (signature, of) =>
        swapFromTransaction(await rpc("getTransaction", [signature, READ_TX]), { ...of, usdcMint }),
      depositQuote: () => {
        if (!keys.pro && !keys.demo) return undefined;
        coingecko ??= createCoinGecko({ keys });
        const prices = coingecko;
        return (mint, usdc) => readDepositQuote({ mint, usdc }, { coingecko: prices });
      },
      buybackPayers: BUYBACK_PAYERS[NETWORK],
      swaps: jupiterSwaps(rpc, env),
      chain: chainAttempts(rpc),
      packsOnSale,
    });
    slot[KEY] = {
      routes,
      community,
      store,
      readTransaction: (signature) => rpc("getTransaction", [signature, READ_TX]),
    };
    return { routes };
  } catch (error) {
    return off(error instanceof Error ? error.message : "the checkout file could not be opened");
  }
}

/** The operator's fee record, from the running server: it alone holds the purchase records the record reads. */
export async function handleCheckoutRecord(request: Request): Promise<Response> {
  const running = checkoutRoutes();
  if ("off" in running) return Response.json({ error: "Not found." }, { status: 404 });
  return recordReply(request, {
    key: process.env.CHECKOUT_RECORD_KEY,
    record: running.routes.record,
    ownerRecord: running.routes.ownerRecord,
    payouts: slot[KEY]?.store?.payouts,
  });
}

/** Records a payout the operator sent, read from the chain by this server. */
export async function handleCheckoutPayout(request: Request): Promise<Response> {
  const running = checkoutRoutes();
  const { store, readTransaction } = slot[KEY] ?? {};
  if ("off" in running || !store || !readTransaction)
    return Response.json({ error: "Not found." }, { status: 404 });
  return payoutReply(request, {
    key: process.env.CHECKOUT_RECORD_KEY,
    store,
    readPayout: async (signature) =>
      payoutFromTransaction(await readTransaction(signature), NETWORKS[NETWORK].usdcMint),
    now: Date.now,
  });
}

/** The operator's view of sales and pages, and the switch that turns a page, an owner or a token off. */
export async function handleOperator(request: Request): Promise<Response> {
  const running = checkoutRoutes();
  const { store, community } = slot[KEY] ?? {};
  if ("off" in running || !store) return Response.json({ error: "Not found." }, { status: 404 });
  return operatorReply(request, {
    key: process.env.CHECKOUT_RECORD_KEY,
    store,
    paid: () =>
      (purchaseStore()?.paid() ?? []).map((p) => ({
        id: p.id,
        createdAt: p.createdAt,
        wallet: p.wallet,
        packType: p.packType,
        price: p.price,
        signature: p.signature,
        delivered: p.card === "delivered" && !p.resolution,
        resolved: !!p.resolution,
      })),
    pages: () => community?.pages() ?? [],
    blockedBySetting: () => blockedBySetting(process.env),
    now: Date.now,
  });
}

const DEMO_ROOT = "/api/checkout/demo/";

export async function handleCheckout(request: Request): Promise<Response> {
  const demo = new URL(request.url).pathname.startsWith(DEMO_ROOT);
  if (demo && networkHides(NETWORK, "checkout")) return new Response(null, { status: 404 });
  const running = checkoutRoutes();
  // With no checkout here, no Card came from a token page: the ribbon reads that, not a refusal.
  if ("off" in running && request.method === "GET" && CARD_ORIGIN_PATH.test(new URL(request.url).pathname))
    return Response.json({ origin: null });
  if ("off" in running)
    return Response.json(
      { error: CHECKOUT_OFF.error, code: CHECKOUT_OFF.code },
      { status: CHECKOUT_OFF.status, headers: { "cache-control": "no-store" } },
    );
  if (new URL(request.url).pathname === "/api/checkout/pages" && slot[KEY]?.community)
    return slot[KEY].community.handle(request);
  // A site that keeps no token pages has none for any token: the same answer as a token with no published page.
  const asked = new URL(request.url);
  if (
    asked.pathname === "/api/checkout/pages" &&
    request.method === "GET" &&
    [...asked.searchParams.keys()].join() === "mint"
  )
    return Response.json(null, { headers: { "cache-control": "no-store" } });
  // The demo app on this site: registered like any app (CHECKOUT_DEMO_APP, default kasor-demo), its key in CHECKOUT_DEMO_KEY.
  if (demo)
    return createDemoRoutes({
      checkout: running.routes,
      app: process.env.CHECKOUT_DEMO_APP ?? "kasor-demo",
      key: process.env.CHECKOUT_DEMO_KEY,
    }).handle(request);
  return running.routes.handle(request);
}

export function checkoutRecords() {
  checkoutRoutes();
  return slot[KEY];
}

export function currentTokenPage(mint: string) {
  checkoutRoutes();
  return slot[KEY]?.community?.current(mint);
}

export function closeCheckout() {
  const running = slot[KEY];
  delete slot[KEY];
  try {
    running?.community?.close();
  } finally {
    running?.store?.close();
  }
}
