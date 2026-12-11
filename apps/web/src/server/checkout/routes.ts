import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  BUBBLEGUM_PROGRAM_ADDRESS,
  MPL_CORE_PROGRAM_ADDRESS,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "@kasor/sdk";
import type { DepositQuote, PublicSessionView, SessionState, WindowSession } from "@/lib/checkout/session";
import { NETWORKS, type Network } from "@/lib/config";
import { USDC_DECIMALS } from "@/lib/money";
import { createLimiter, limitMessage } from "@/server/limiter";
import type { Hold } from "@/server/purchases/store";
import { visitorAddress } from "@/server/visitor";
import { type CheckoutApp, keyMatches, returnAllowed } from "./apps";
import { feeOf, PACK_FEE_BPS } from "./fees";
import { CHECKOUT_OFF, type Refusal, refusal } from "./refusal";
import type { AppSession, CheckoutStore, PublicSession, StoredSession } from "./store";

/** What the checkout needs from the purchase record: the payment and the Card are judged there, never by the window. */
export type CheckoutPurchase = {
  wallet: string;
  packType: string | null;
  /** The pack's price in USDC base units (6 decimals). */
  price: bigint | null;
  payment: "unsigned" | "accepted" | "paid" | "failed" | "expired";
  /** The reservation's hold; a pack never paid for whose hold is gone can be replaced. */
  hold?: Hold;
  signature: string | null;
  card: { address: string; name: string; imageUrl: string | null } | null;
};

/** One finalized transaction as the sale check reads it (`saleFromTransaction`). */
export type SaleRead = {
  failed: boolean;
  signers: string[];
  /** The transaction's top-level instructions: each program and the accounts it was given. */
  instructions: { program: string; accounts: string[] }[];
  /** Each owner's change in USDC base units across the transaction. */
  usdcChange: Record<string, bigint>;
  blockTime: number | null;
  /** The slot it landed in, which orders it against the swap that follows. */
  slot?: bigint | null;
};

/** One finalized swap as the swap check reads it, for the Player's wallet and the app's deposit token. */
export type SwapRead = {
  failed: boolean;
  signers: string[];
  /** The wallet's change in USDC base units: negative for what the swap spent. */
  usdcChange: bigint;
  /** What the wallet gained of the deposit token, in its base units (lamports for SOL, the fee added back). */
  received: bigint;
  decimals: number;
  blockTime: number | null;
  slot?: bigint | null;
};

/** One paid rip through an app's checkout, as the fee record lists it. Amounts are USDC base units. */
export type RipRecord = {
  app: string;
  session: string;
  openedAt: number;
  reference: string | null;
  wallet: string;
  pack: string | null;
  price: string;
  paymentSignature: string | null;
  packFeeBps: number;
  packFee: string;
  share: string;
  state: SessionState;
};

export type CheckoutDeps = {
  network: Network;
  apps: () => CheckoutApp[];
  store: CheckoutStore;
  now: () => number;
  newId: () => string;
  purchaseOf: (purchaseId: string) => Promise<CheckoutPurchase | undefined>;
  readSale: (signature: string) => Promise<SaleRead | undefined>;
  readSwap: (signature: string, of: { wallet: string; mint: string }) => Promise<SwapRead | undefined>;
  /** CoinGecko's price of an amount of USDC in a token; undefined on a server without a CoinGecko key. */
  depositQuote: () => ((mint: string, usdc: bigint) => Promise<DepositQuote>) | undefined;
  /** The addresses Collector Crypt pays a Card's buyback from, which co-sign the sale. */
  buybackPayers: readonly string[];
  /**
   * The Packs a token's own checkout offers now (null: USDC), read again before every reservation. Without it no
   * public session opens (ADR 0016).
   */
  tokenPacks?: (destination: string | null) => Promise<string[]>;
  /** Whether a sale's USDC can be swapped on this network: elsewhere a sold public checkout is finished. */
  swapsLive?: boolean;
};

const ID = /^[0-9a-f]{32}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/;
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY_BYTES = 8 * 1024;
/** The most USDC a deposit-token price is asked for: a $1,000 pack's best Card sells for well under it. */
const MAX_QUOTE_USDC = 100_000_000_000n;
/** A session whose pack was not paid for reads abandoned after this long without a change. */
export const ABANDON_AFTER_MS = 30 * 60_000;
/** How long a returning Player is offered a pack an earlier session paid for. */
const WAITING_FOR_MS = 30 * 86_400_000;
/** How far a sale's block time may sit before the session opened, for the chain's clock against ours. */
const CLOCK_SLACK_SECS = 120;
/** The programs that move a Card: Metaplex Core, Token Metadata (pNFT and legacy) and Bubblegum (compressed). */
const CARD_PROGRAMS: readonly string[] = [
  MPL_CORE_PROGRAM_ADDRESS,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  BUBBLEGUM_PROGRAM_ADDRESS,
];

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (r: Refusal, extra: Record<string, unknown> = {}) =>
  json(r.status, { error: r.error, code: r.code, ...extra });

const NOT_FOUND = refusal(404, "NOT_FOUND", "No such checkout session.");
const WRONG_KEY = refusal(401, "WRONG_KEY", "This key is not the app's server key.");
const ENDED = refusal(409, "SESSION_ENDED", "This checkout has ended.");
const NOT_REVEALED = refusal(409, "NOT_REVEALED", "This checkout's Card has not been revealed yet.");
const NOT_SOLD = refusal(409, "NOT_SOLD", "This checkout's Card has not been sold.");
const NO_DEPOSIT_TOKEN = refusal(409, "NO_DEPOSIT_TOKEN", "This app takes its deposits in USDC.");
const BAD_WALLET = refusal(400, "BAD_WALLET", "wallet must be a Solana address.");
const WRONG_SECRET = refusal(401, "WRONG_SECRET", "This is not the secret this checkout was opened with.");
/** How many of a wallet's checkouts the recovery list returns. */
const RECOVERY_LIST = 20;
/** Holds that end a reservation nobody paid for: its session may take another pack. */
const GONE_HOLDS: readonly (Hold | undefined)[] = ["cancelled", "lapsed", "superseded", "void"];

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const secretMatches = (s: PublicSession, secret: unknown) => {
  if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return false;
  return timingSafeEqual(Buffer.from(sha256(secret), "hex"), Buffer.from(s.secretHash, "hex"));
};

/** A purchase that can no longer be paid: its session may hold another in its place. */
const replaceable = (p: CheckoutPurchase | undefined) =>
  p === undefined ||
  p.payment === "failed" ||
  p.payment === "expired" ||
  (p.payment === "unsigned" && GONE_HOLDS.includes(p.hold));

async function readJson(request: Request): Promise<Record<string, unknown> | undefined> {
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BODY_BYTES) return undefined;
  try {
    const value = JSON.parse(text || "{}") as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Paid by the purchase record's word: its payment proven, or its Card delivered (which only a paid pack gets). */
const paidFor = (
  p: CheckoutPurchase | undefined,
): p is CheckoutPurchase & { payment: "paid" | "accepted" | "unsigned" } =>
  p !== undefined &&
  p.payment !== "failed" &&
  p.payment !== "expired" &&
  (p.payment === "paid" || p.card !== null);

const saleOf = (s: StoredSession) =>
  s.saleSignature && s.saleAmount !== null
    ? { signature: s.saleSignature, amount: s.saleAmount.toString() }
    : undefined;

const bearer = (request: Request) =>
  /^Bearer (\S{1,200})$/.exec(request.headers.get("authorization") ?? "")?.[1];

export function createCheckoutRoutes(deps: CheckoutDeps) {
  const { store, now } = deps;
  const mint = NETWORKS[deps.network].usdcMint;
  const openLimit = createLimiter({ windowMs: 60_000, max: 20, now });
  const changeLimit = createLimiter({ windowMs: 60_000, max: 60, now });
  const readLimit = createLimiter({ windowMs: 60_000, max: 240, now });
  const appOf = (id: string) => deps.apps().find((a) => a.id === id);

  const limited = (limiter: ReturnType<typeof createLimiter>, request: Request) => {
    const hit = limiter.hit(visitorAddress(request));
    return hit.ok ? undefined : refuse(refusal(429, "TOO_MANY", limitMessage(hit.retryAfterSecs)));
  };

  type Loaded = { s: StoredSession; app?: CheckoutApp; state: SessionState; purchase?: CheckoutPurchase };
  /** An App's session whose App is still registered: the only kind the App routes act on. */
  type AppLoaded = Loaded & { s: AppSession; app: CheckoutApp };
  const isApp = (l: Loaded | undefined): l is AppLoaded => l !== undefined && l.s.kind === "app" && !!l.app;

  function stateOf(s: StoredSession, purchase: CheckoutPurchase | undefined): SessionState {
    if (s.ended) return s.ended;
    if (paidFor(purchase)) return purchase.card ? "revealed" : "paid";
    return now() - s.updatedAt > ABANDON_AFTER_MS ? "abandoned" : "opened";
  }

  /** Reads a session with what its purchase says now, ending it sold on a sale the window reported before the chain had it. */
  async function load(id: unknown): Promise<Loaded | undefined> {
    let s = typeof id === "string" && ID.test(id) ? store.get(id) : undefined;
    if (!s) return undefined;
    const app = s.kind === "app" ? appOf(s.app) : undefined;
    if (s.kind === "app" && !app) return undefined;
    const purchase = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
    if (s.pendingSale && !s.ended && purchase) {
      const signature = s.pendingSale.signature;
      const judged = await judgeSale(s, purchase, signature);
      if ("amount" in judged) {
        if (store.end(s, "sold", now(), { signature, amount: judged.amount, slot: judged.slot }))
          s = store.get(s.id) as StoredSession;
      } else if ("code" in judged && judged.code === "SALE_FAILED" && store.saleNotLanded(s, now()))
        s = store.get(s.id) as StoredSession;
    }
    return { s, app, purchase, state: stateOf(s, purchase) };
  }

  async function loadApp(id: unknown): Promise<AppLoaded | undefined> {
    const found = await load(id);
    return isApp(found) ? found : undefined;
  }

  /** A session this request has just written, read back. */
  async function reload(id: string): Promise<Loaded> {
    const found = await load(id);
    if (!found) throw new Error(`checkout session ${id} is gone after a write`);
    return found;
  }
  async function reloadApp(id: string): Promise<AppLoaded> {
    const found = await reload(id);
    if (!isApp(found)) throw new Error(`checkout session ${id} is not an App's`);
    return found;
  }

  function paidPart({ s, purchase }: Loaded) {
    const paid = paidFor(purchase);
    return {
      wallet: paid ? purchase.wallet : undefined,
      pack:
        paid && purchase.packType
          ? { code: purchase.packType, price: purchase.price?.toString(), signature: purchase.signature }
          : undefined,
      card: paid && purchase.card ? purchase.card : undefined,
      sale: saleOf(s),
      salePending: s.pendingSale && !s.ended ? s.pendingSale.signature : undefined,
      continuedIn: (s.kind === "app" && s.continuedIn) || undefined,
      swap: s.swap ? { ...s.swap, amount: s.swap.amount.toString() } : undefined,
    };
  }

  /** What the window may know: no app reference, nothing an app's server alone should read. */
  function windowView(loaded: AppLoaded): WindowSession {
    const { s, app, state } = loaded;
    return {
      id: s.id,
      state,
      app: {
        id: app.id,
        name: app.name,
        theme: app.theme,
        ...(s.depositToken ? { depositToken: s.depositToken } : {}),
      },
      packs: s.packs,
      alwaysSell: s.alwaysSell,
      returnUrl: s.returnUrl,
      ...paidPart(loaded),
    };
  }

  /** What Ana's screen and her recovery list read of her own checkout: never its secret. */
  function publicView(loaded: Loaded & { s: PublicSession }): PublicSessionView {
    const { s, state } = loaded;
    const { wallet: _paidBy, continuedIn: _never, ...paid } = paidPart(loaded);
    return {
      id: s.id,
      kind: "public",
      state,
      destination: s.depositToken,
      wallet: s.wallet,
      source: s.source,
      packs: s.packs,
      ...paid,
      ...(s.pendingSwap ? { swapPending: s.pendingSwap.signature } : {}),
      ...(s.unverifiedSwap ? { swapUnverified: true as const } : {}),
    };
  }

  const viewOf = (loaded: Loaded) =>
    loaded.s.kind === "public"
      ? publicView(loaded as Loaded & { s: PublicSession })
      : windowView(loaded as AppLoaded);

  /** What the app's server reads with its key. Versioned: fields are added, never renamed. */
  function receipt({ s, state, purchase }: AppLoaded) {
    const paid = paidFor(purchase) ? purchase : undefined;
    const sale = saleOf(s);
    return {
      version: 1,
      id: s.id,
      app: s.app,
      network: deps.network,
      reference: s.reference,
      state,
      wallet: paid?.wallet ?? null,
      openedAt: s.createdAt,
      endedAt: s.endedAt,
      payment:
        paid?.packType && paid.price !== null
          ? {
              pack: paid.packType,
              amount: paid.price.toString(),
              decimals: USDC_DECIMALS,
              mint,
              signature: paid.signature,
            }
          : null,
      card: paid?.card ?? null,
      sale: sale ? { ...sale, decimals: USDC_DECIMALS, mint } : null,
      depositToken: s.depositToken,
      swap: s.swap ? { ...s.swap, amount: s.swap.amount.toString() } : null,
      ...(s.continuedIn ? { continuedIn: s.continuedIn } : {}),
      claimedAt: s.claimedAt,
    };
  }

  async function judgeSale(
    s: StoredSession,
    purchase: CheckoutPurchase,
    signature: string,
  ): Promise<Refusal | { amount: bigint; slot: bigint | null } | { pending: true }> {
    const card = purchase.card?.address;
    if (!card) return NOT_REVEALED;
    const read = await deps.readSale(signature);
    if (!read) return { pending: true };
    if (read.failed) return refusal(400, "SALE_FAILED", "This sale failed on chain.");
    if (!read.signers.includes(purchase.wallet))
      return refusal(
        400,
        "SALE_NOT_THIS_WALLET",
        "This sale was not signed by the wallet that bought the pack.",
      );
    if (!read.instructions.some((ix) => CARD_PROGRAMS.includes(ix.program) && ix.accounts.includes(card)))
      return refusal(400, "SALE_NOT_THIS_CARD", "This transaction does not move this checkout's Card.");
    const amount = read.usdcChange[purchase.wallet] ?? 0n;
    if (amount <= 0n) return refusal(400, "SALE_PAID_NOTHING", "This sale paid the wallet no USDC.");
    const payers = Object.entries(read.usdcChange).filter(
      ([owner, change]) => change < 0n && owner !== purchase.wallet,
    );
    if (payers.length === 0 || payers.some(([owner]) => !deps.buybackPayers.includes(owner)))
      return refusal(400, "SALE_NOT_FROM_BUYBACK", "Only Collector Crypt's buyback may pay for this sale.");
    if (!read.signers.some((signer) => deps.buybackPayers.includes(signer)))
      return refusal(400, "SALE_NOT_FROM_BUYBACK", "Only Collector Crypt's buyback may pay for this sale.");
    if (read.blockTime === null)
      return refusal(
        400,
        "SALE_UNDATED",
        "This sale has no time on chain, so it cannot be placed after the checkout opened.",
      );
    if (read.blockTime < s.createdAt / 1000 - CLOCK_SLACK_SECS)
      return refusal(400, "SALE_BEFORE_SESSION", "This sale happened before the checkout opened.");
    return { amount, slot: read.slot ?? null };
  }

  async function open(request: Request) {
    const tooMany = limited(openLimit, request);
    if (tooMany) return tooMany;
    // A sale is checked against the buyback's payers: where none is known, no session could end sold.
    if (deps.buybackPayers.length === 0) return refuse(CHECKOUT_OFF);
    const body = await readJson(request);
    if (!body) return refuse(refusal(400, "BAD_REQUEST", "The request is not JSON."));
    if ("destination" in body || "wallet" in body) {
      if ("app" in body || "returnUrl" in body || request.headers.has("authorization"))
        return refuse(
          refusal(
            400,
            "MIXED",
            "A checkout is opened by an App with its key, or by a wallet for a token: not both.",
          ),
        );
      return openPublic(body);
    }
    const app = typeof body.app === "string" ? appOf(body.app) : undefined;
    if (!app) return refuse(refusal(404, "UNKNOWN_APP", "No app is registered with this id."));
    const key = bearer(request);
    if (key === undefined || !keyMatches(app, key)) return refuse(WRONG_KEY);
    if (typeof body.returnUrl !== "string" || !returnAllowed(app, body.returnUrl))
      return refuse(refusal(400, "RETURN_NOT_ALLOWED", "This return address is not one the app registered."));
    const reference = body.reference ?? null;
    if (reference !== null && (typeof reference !== "string" || reference.length > 128))
      return refuse(refusal(400, "BAD_REFERENCE", "reference must be text of at most 128 characters."));
    const s = store.open(
      {
        id: deps.newId(),
        app: app.id,
        reference,
        returnUrl: body.returnUrl,
        packs: app.packs,
        alwaysSell: app.alwaysSell,
        depositToken: app.depositToken ?? null,
      },
      now(),
    );
    return json(201, { session: windowView(await reloadApp(s.id)) });
  }

  /** Ana's own checkout for a token: her wallet, the token and the Packs offered for it now are fixed at opening. */
  async function openPublic(body: Record<string, unknown>): Promise<Response> {
    if (!deps.tokenPacks) return refuse(CHECKOUT_OFF);
    const { destination, wallet } = body;
    if (destination !== null && (typeof destination !== "string" || !WALLET.test(destination)))
      return refuse(refusal(400, "BAD_DESTINATION", "destination must be a token's mint, or null for USDC."));
    if (typeof wallet !== "string" || !WALLET.test(wallet)) return refuse(BAD_WALLET);
    const source = body.source ?? "direct";
    // A page or its button opens a session through the page, which names its own token and Packs.
    if (source !== "direct") return refuse(refusal(400, "BAD_SOURCE", "Only a direct checkout opens here."));
    const token = destination === mint ? null : destination;
    let packs: string[];
    try {
      packs = await deps.tokenPacks(token);
    } catch {
      return refuse(
        refusal(503, "PRICES_OFF", "This token's Packs can't be checked right now. Try again in a minute."),
      );
    }
    if (packs.length === 0)
      return refuse(refusal(409, "NO_PACKS", "No Pack can be bought for this token right now."));
    const secret = randomBytes(32).toString("hex");
    const s = store.openPublic(
      { id: deps.newId(), wallet, destination: token, source, packs, secretHash: sha256(secret) },
      now(),
    );
    const loaded = await load(s.id);
    if (!loaded) throw new Error(`checkout session ${s.id} is gone after a write`);
    return json(201, { session: viewOf(loaded), secret });
  }

  /** A wallet's own checkouts that hold a paid Pack and wait for a step: the way back on another device. */
  async function ofWallet(request: Request): Promise<Response> {
    const wallet = new URL(request.url).searchParams.get("wallet") ?? "";
    if (!WALLET.test(wallet)) return refuse(BAD_WALLET);
    const sessions: PublicSessionView[] = [];
    for (const s of store.publicOf(wallet)) {
      if (sessions.length === RECOVERY_LIST) break;
      const purchase = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
      if (purchase?.wallet !== wallet) continue;
      const state = stateOf(s, purchase);
      const waitsForSwap =
        state === "sold" &&
        s.depositToken !== null &&
        !s.swap &&
        !s.unverifiedSwap &&
        deps.swapsLive === true;
      if (state !== "paid" && state !== "revealed" && !waitsForSwap) continue;
      sessions.push(publicView({ s, purchase, state }));
    }
    return json(200, { sessions });
  }

  async function reportSold(id: string, signature: unknown): Promise<Response> {
    if (typeof signature !== "string" || !SIGNATURE.test(signature))
      return refuse(refusal(400, "BAD_REQUEST", "signature must be the sale's transaction signature."));
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state, purchase } = found;
    if (s.ended === "sold" && s.saleSignature === signature) return json(200, { session: viewOf(found) });
    if (s.ended) return refuse(ENDED);
    if (state !== "revealed" || !purchase) return refuse(NOT_REVEALED);
    const used = refusal(409, "SALE_USED", "This transaction already ended another checkout.");
    if (store.signatureUsed(signature)) return refuse(used);
    const judged = await judgeSale(s, purchase, signature);
    if ("pending" in judged) {
      const attempt = { signature, validUntil: null, bytes: null };
      if (s.pendingSale?.signature !== signature && !store.saleReported(s, attempt, now()))
        return reportSold(id, signature);
      return json(202, {
        code: "SALE_PENDING",
        error: "The sale is not on chain yet. It is checked again on every read.",
        session: viewOf(await reload(id)),
      });
    }
    if (!("amount" in judged)) return refuse(judged);
    if (!store.end(s, "sold", now(), { signature, amount: judged.amount, slot: judged.slot }))
      return store.signatureUsed(signature) ? refuse(used) : reportSold(id, signature);
    return json(200, { session: viewOf(await reload(id)) });
  }

  async function keep(id: string, secret: unknown): Promise<Response> {
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state } = found;
    // Ana's checkout is found by her wallet, which anyone can name: ending it takes the secret she was handed.
    if (s.kind === "public" && !secretMatches(s, secret)) return refuse(WRONG_SECRET);
    if (s.ended === "kept") return json(200, { session: viewOf(found) });
    if (s.ended) return refuse(ENDED);
    if (s.kind === "app" && s.alwaysSell)
      return refuse(refusal(409, "KEEP_NOT_OFFERED", "This app always sells the Card."));
    if (state !== "revealed") return refuse(NOT_REVEALED);
    if (s.pendingSale) return refuse(refusal(409, "SALE_PENDING", "A sale of this Card is on its way."));
    if (!store.end(s, "kept", now())) return keep(id, secret);
    return json(200, { session: viewOf(await reload(id)) });
  }

  async function waiting(id: string, request: Request): Promise<Response> {
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    const wallet = new URL(request.url).searchParams.get("wallet") ?? "";
    if (!WALLET.test(wallet)) return refuse(refusal(400, "BAD_REQUEST", "wallet is required."));
    const list = [];
    for (const earlier of store.unfinished(found.app.id, now() - WAITING_FOR_MS)) {
      if (earlier.id === id) continue;
      const loaded = await loadApp(earlier.id);
      if (!loaded || loaded.app.id !== found.app.id || loaded.purchase?.wallet !== wallet) continue;
      if (loaded.state !== "paid" && loaded.state !== "revealed") continue;
      list.push({ id: earlier.id, state: loaded.state, card: loaded.purchase.card ?? undefined });
    }
    return json(200, { waiting: list });
  }

  async function continueInto(id: string, into: unknown): Promise<Response> {
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    const target = await loadApp(into);
    const notWaiting = refusal(409, "NOT_WAITING", "That checkout has no paid pack waiting in this app.");
    if (!target || target.app.id !== found.app.id || target.s.id === id) return refuse(notWaiting);
    if (target.state !== "paid" && target.state !== "revealed") return refuse(notWaiting);
    if (found.s.continuedIn === target.s.id) return json(200, { session: windowView(found) });
    if (found.s.ended) return refuse(ENDED);
    if (found.purchase?.payment === "accepted" || paidFor(found.purchase))
      return refuse(refusal(409, "SESSION_PAID", "This checkout has its own pack."));
    if (!store.continuedIn(found.s, target.s.id, now())) return continueInto(id, into);
    return json(200, { session: windowView(await reloadApp(id)) });
  }

  async function depositToken(id: string, request: Request): Promise<Response> {
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    const token = found.s.depositToken;
    if (!token) return refuse(NO_DEPOSIT_TOKEN);
    const amount = new URL(request.url).searchParams.get("amount") ?? "";
    if (!/^\d{1,12}$/.test(amount) || BigInt(amount) > MAX_QUOTE_USDC)
      return refuse(
        refusal(400, "BAD_REQUEST", "amount must be whole USDC base units, at most 100,000 USDC."),
      );
    const quote = deps.depositQuote();
    if (!quote) return refuse(refusal(503, "PRICES_OFF", "Token prices can't be read on this server."));
    try {
      return json(200, { quote: await quote(token, BigInt(amount)) });
    } catch {
      return refuse(
        refusal(503, "PRICES_OFF", "Token prices can't be read right now. Try again in a minute."),
      );
    }
  }

  /** The window's report of the sale's USDC swapped into the app's deposit token: kept only as the chain shows it. */
  async function reportSwap(id: string, signature: unknown): Promise<Response> {
    if (typeof signature !== "string" || !SIGNATURE.test(signature))
      return refuse(refusal(400, "BAD_REQUEST", "signature must be the swap's transaction signature."));
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state, purchase } = found;
    if (s.swap?.signature === signature) return json(200, { session: windowView(found) });
    if (s.swap) return refuse(refusal(409, "SWAPPED", "This checkout's sale was swapped already."));
    if (state !== "sold" || !purchase || s.saleAmount === null || s.endedAt === null) return refuse(NOT_SOLD);
    if (!s.depositToken) return refuse(NO_DEPOSIT_TOKEN);
    // A session whose swap the server issued settles it from that swap alone.
    if (s.issuedSwap || s.pendingSwap || s.unverifiedSwap)
      return refuse(refusal(409, "SWAP_ISSUED", "This checkout's swap is the one Kasor issued."));
    const used = refusal(409, "SWAP_USED", "This transaction is another checkout's.");
    if (store.signatureUsed(signature)) return refuse(used);
    const read = await deps.readSwap(signature, { wallet: purchase.wallet, mint: s.depositToken });
    if (!read)
      return json(202, {
        code: "SWAP_PENDING",
        error: "The swap is not on chain yet. Report it again in a moment.",
        session: windowView(found),
      });
    const no = (code: string, words: string) => refuse(refusal(400, code, words));
    if (read.failed) return no("SWAP_FAILED", "This swap failed on chain.");
    if (!read.signers.includes(purchase.wallet))
      return no("SWAP_NOT_THIS_WALLET", "This swap was not signed by the wallet that sold the Card.");
    // The window swaps the whole sale, exactly: anything else is another swap of the same wallet.
    if (-read.usdcChange !== s.saleAmount)
      return no("SWAP_NOT_THE_SALE", "This swap did not spend the sale's USDC.");
    if (read.received <= 0n) return no("SWAP_PAID_NOTHING", "This swap paid the wallet none of the token.");
    if (read.blockTime === null)
      return no("SWAP_UNDATED", "This swap has no time on chain, so it cannot be placed after the sale.");
    if (read.blockTime < s.endedAt / 1000 - CLOCK_SLACK_SECS)
      return no("SWAP_BEFORE_SALE", "This swap happened before the Card was sold.");
    if (s.saleSlot !== null && (read.slot == null || read.slot <= s.saleSlot))
      return no("SWAP_BEFORE_SALE", "This swap happened before the Card was sold.");
    const swap = { signature, mint: s.depositToken, amount: read.received, decimals: read.decimals };
    if (!store.swapped(s, swap, now()))
      return store.signatureUsed(signature) ? refuse(used) : reportSwap(id, signature);
    return json(200, { session: windowView(await reloadApp(id)) });
  }

  /** The paid rips of one app, or of every app, newest first: each with its pack, its Pack Fee and the app's share. */
  async function record(appId?: string): Promise<RipRecord[]> {
    const rows: RipRecord[] = [];
    for (const s of store.withPurchase(appId)) {
      const purchase = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
      if (!paidFor(purchase) || purchase.price === null) continue;
      // A rip bound before the fee record carries no rate: it owes nothing.
      const packFeeBps = s.packFeeBps;
      if (packFeeBps === null) continue;
      const { packFee, share } = feeOf(purchase.price, packFeeBps);
      rows.push({
        app: s.app,
        session: s.id,
        openedAt: s.createdAt,
        reference: s.reference,
        wallet: purchase.wallet,
        pack: purchase.packType,
        price: purchase.price.toString(),
        paymentSignature: purchase.signature,
        packFeeBps,
        packFee: packFee.toString(),
        share: share.toString(),
        state: stateOf(s, purchase),
      });
    }
    return rows;
  }

  async function rips(request: Request): Promise<Response> {
    const app = appOf(new URL(request.url).searchParams.get("app") ?? "");
    const key = bearer(request);
    if (!app || key === undefined || !keyMatches(app, key)) return refuse(WRONG_KEY);
    const list = await record(app.id);
    const share = list.reduce((sum, r) => sum + BigInt(r.share), 0n);
    return json(200, { app: app.id, rips: list, share: share.toString(), decimals: USDC_DECIMALS });
  }

  async function forApp(id: string, request: Request): Promise<AppLoaded | Response> {
    const key = bearer(request);
    if (!key) return refuse(WRONG_KEY);
    const found = await loadApp(id);
    if (!found) return refuse(NOT_FOUND);
    // Another app's key is refused as a wrong one: it learns nothing about whose session this is.
    if (!keyMatches(found.app, key)) return refuse(WRONG_KEY);
    return found;
  }

  async function claim(id: string, request: Request): Promise<Response> {
    const found = await forApp(id, request);
    if (found instanceof Response) return found;
    if (found.s.claimedAt !== null)
      return refuse(refusal(409, "ALREADY_CLAIMED", "This session was claimed before."), {
        receipt: receipt(found),
      });
    if (found.state !== "sold")
      return refuse(refusal(409, "NOT_SOLD", "Only a sold session can be claimed."), {
        receipt: receipt(found),
      });
    if (!store.claim(found.s, now())) return claim(id, request);
    return json(200, { receipt: receipt(await reloadApp(id)) });
  }

  /** Asked by the pack route before it reserves a pack for a checkout: nothing is reserved when it refuses. */
  async function beforeReserve(
    id: unknown,
    packType: unknown,
    wallet: unknown,
  ): Promise<Refusal | undefined> {
    const found = await load(id);
    if (!found) return NOT_FOUND;
    const { s, purchase } = found;
    if (s.ended) return ENDED;
    if (s.kind === "public" && wallet !== s.wallet)
      return refusal(403, "NOT_THIS_WALLET", "This checkout was opened for another wallet.");
    if (typeof packType !== "string" || !(await offers(s, packType)))
      return refusal(400, "PACK_NOT_OFFERED", "This checkout does not offer this pack.");
    if (purchase?.payment === "accepted")
      return refusal(409, "SESSION_PAYING", "This checkout's payment is on its way.");
    if (paidFor(purchase)) return refusal(409, "SESSION_PAID", "This checkout's pack is already paid for.");
    return undefined;
  }

  /** An App's Packs are its own; a token's are read again, as a Pack may have stopped being offered for it. */
  async function offers(s: StoredSession, packType: string): Promise<boolean> {
    if (!s.packs.includes(packType)) return false;
    if (s.kind === "app") return true;
    if (!deps.tokenPacks) return false;
    try {
      return (await deps.tokenPacks(s.depositToken)).includes(packType);
    } catch {
      return false;
    }
  }

  /**
   * Records the purchase the pack route reserved as this session's pack. A purchase this request did not create (a
   * replayed attempt) is taken only if it is already the session's. The session keeps one live purchase: it takes a
   * new one only in place of one that can no longer be paid.
   */
  async function bindPurchase(
    id: string,
    purchaseId: string,
    created: boolean,
    packType: unknown,
  ): Promise<Refusal | undefined> {
    const s = ID.test(id) ? store.get(id) : undefined;
    if (!s) return NOT_FOUND;
    const purchase = await deps.purchaseOf(purchaseId);
    // A replayed attempt answers with the pack first asked for, which need not be the one asked for now.
    if (!purchase || purchase.packType !== packType)
      return refusal(409, "NOT_THIS_PACK", "This reservation is for another pack.");
    if (s.purchaseId === purchaseId) return undefined;
    if (!created)
      return refusal(409, "NOT_THIS_CHECKOUT", "This reservation was not made for this checkout.");
    if (s.kind === "public" && purchase.wallet !== s.wallet)
      return refusal(403, "NOT_THIS_WALLET", "This checkout was opened for another wallet.");
    const held = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
    if (!replaceable(held))
      return refusal(409, "SESSION_HOLDS_A_PACK", "This checkout holds a pack that may still be paid for.");
    if (store.bind(s, purchaseId, s.kind === "app" ? PACK_FEE_BPS : null, now())) return undefined;
    const now_ = store.get(id);
    if (now_ && now_.revision !== s.revision && now_.purchaseId !== purchaseId)
      return bindPurchase(id, purchaseId, created, packType);
    return now_?.purchaseId === purchaseId
      ? undefined
      : refusal(409, "NOT_THIS_CHECKOUT", "This reservation belongs to another checkout.");
  }

  return {
    beforeReserve,
    bindPurchase,
    record,
    async handle(request: Request): Promise<Response> {
      const parts = new URL(request.url).pathname.split("/").filter(Boolean);
      if (parts[0] === "api" && parts[1] === "checkout" && parts[2] === "rips" && parts.length === 3) {
        if (request.method !== "GET") return refuse(refusal(405, "METHOD", "Use GET."));
        return limited(readLimit, request) ?? rips(request);
      }
      if (parts[0] !== "api" || parts[1] !== "checkout" || parts[2] !== "sessions" || parts.length > 5)
        return refuse(refusal(404, "NOT_FOUND", "Not found."));
      const [id, action] = [parts[3], parts[4]];
      const get = request.method === "GET";
      if (!id) {
        if (request.method === "POST") return open(request);
        if (get) return limited(readLimit, request) ?? ofWallet(request);
        return refuse(refusal(405, "METHOD", "Use POST."));
      }
      const tooMany = limited(get ? readLimit : changeLimit, request);
      if (tooMany) return tooMany;
      if (get && !action) {
        const found = await load(id);
        return found ? json(200, { session: viewOf(found) }) : refuse(NOT_FOUND);
      }
      if (get && action === "waiting") return waiting(id, request);
      if (get && action === "deposit-token") return depositToken(id, request);
      if (get && action === "result") {
        const found = await forApp(id, request);
        return found instanceof Response ? found : json(200, { receipt: receipt(found) });
      }
      if (request.method === "POST") {
        if (action === "sold") return reportSold(id, (await readJson(request))?.signature);
        if (action === "keep") return keep(id, (await readJson(request))?.secret);
        if (action === "swapped") return reportSwap(id, (await readJson(request))?.signature);
        if (action === "continue") return continueInto(id, (await readJson(request))?.into);
        if (action === "claim") return claim(id, request);
      }
      return refuse(refusal(404, "NOT_FOUND", "Not found."));
    },
  };
}
