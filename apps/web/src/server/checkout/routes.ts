import { NETWORKS, type Network } from "@/lib/config";
import { createLimiter, limitMessage } from "@/server/limiter";
import { visitorAddress } from "@/server/visitor";
import { type CheckoutApp, keyMatches, returnAllowed } from "./apps";
import type { CheckoutStore, StoredSession } from "./store";

/** What the checkout needs from the purchase record: the payment and the Card are judged there, never by the window. */
export type CheckoutPurchase = {
  wallet: string;
  packType: string | null;
  /** The pack's price in USDC base units (6 decimals). */
  price: bigint | null;
  payment: "unsigned" | "accepted" | "paid" | "failed" | "expired";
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
};

export type CheckoutDeps = {
  network: Network;
  apps: () => CheckoutApp[];
  store: CheckoutStore;
  now: () => number;
  newId: () => string;
  purchaseOf: (purchaseId: string) => Promise<CheckoutPurchase | undefined>;
  readSale: (signature: string) => Promise<SaleRead | undefined>;
  /** The addresses Collector Crypt pays a Card's buyback from, which co-sign the sale. */
  buybackPayers: readonly string[];
};

export type SessionState = "opened" | "paid" | "revealed" | "sold" | "kept" | "abandoned";
type Refusal = { status: number; code: string; error: string };

const ID = /^[0-9a-f]{32}$/;
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/;
const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const MAX_BODY_BYTES = 8 * 1024;
const USDC_DECIMALS = 6;
/** A session whose pack was not paid for reads abandoned after this long without a change. */
export const ABANDON_AFTER_MS = 30 * 60_000;
/** How long a returning Player is offered a pack an earlier session paid for. */
const WAITING_FOR_MS = 30 * 86_400_000;
/** How far a sale's block time may sit before the session opened, for the chain's clock against ours. */
const CLOCK_SLACK_SECS = 120;
/** The programs that move a Card: Metaplex Core, Token Metadata (pNFT and legacy) and Bubblegum (compressed). */
export const CARD_PROGRAMS = [
  "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d",
  "metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s",
  "BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY",
];

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = (r: Refusal, extra: Record<string, unknown> = {}) =>
  json(r.status, { error: r.error, code: r.code, ...extra });
const no = (status: number, code: string, error: string): Refusal => ({ status, code, error });

const NOT_FOUND = no(404, "NOT_FOUND", "No such checkout session.");
const WRONG_KEY = no(401, "WRONG_KEY", "This key is not the app's server key.");
const ENDED = no(409, "SESSION_ENDED", "This checkout has ended.");
const NOT_REVEALED = no(409, "NOT_REVEALED", "This checkout's Card has not been revealed yet.");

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
const settled = (
  p: CheckoutPurchase | undefined,
): p is CheckoutPurchase & { payment: "paid" | "accepted" | "unsigned" } =>
  p !== undefined &&
  p.payment !== "failed" &&
  p.payment !== "expired" &&
  (p.payment === "paid" || p.card !== null);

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
    return hit.ok ? undefined : refuse(no(429, "TOO_MANY", limitMessage(hit.retryAfterSecs)));
  };

  type Loaded = { s: StoredSession; app: CheckoutApp; state: SessionState; purchase?: CheckoutPurchase };

  function stateOf(s: StoredSession, purchase: CheckoutPurchase | undefined): SessionState {
    if (s.ended) return s.ended;
    if (settled(purchase)) return purchase.card ? "revealed" : "paid";
    return now() - s.updatedAt > ABANDON_AFTER_MS ? "abandoned" : "opened";
  }

  /** Reads a session with what its purchase says now, settling a sale the window reported before the chain had it. */
  async function load(id: unknown): Promise<Loaded | undefined> {
    let s = typeof id === "string" && ID.test(id) ? store.get(id) : undefined;
    const app = s ? appOf(s.app) : undefined;
    if (!s || !app) return undefined;
    const purchase = s.purchaseId ? await deps.purchaseOf(s.purchaseId) : undefined;
    if (s.pendingSale && !s.ended && purchase) {
      const judged = await judgeSale(s, purchase, s.pendingSale);
      if (
        "amount" in judged &&
        store.end(s, "sold", now(), { signature: s.pendingSale, amount: judged.amount })
      )
        s = store.get(s.id) as StoredSession;
    }
    return { s, app, purchase, state: stateOf(s, purchase) };
  }

  function paidPart({ s, purchase }: Loaded) {
    const paid = settled(purchase);
    return {
      wallet: paid ? purchase.wallet : undefined,
      pack:
        paid && purchase.packType
          ? { code: purchase.packType, price: purchase.price?.toString(), signature: purchase.signature }
          : undefined,
      card: paid && purchase.card ? purchase.card : undefined,
      sale:
        s.saleSignature && s.saleAmount !== null
          ? { signature: s.saleSignature, amount: s.saleAmount.toString() }
          : undefined,
      salePending: s.pendingSale && !s.ended ? s.pendingSale : undefined,
      continuedIn: s.continuedIn ?? undefined,
    };
  }

  /** What the window may know: no app reference, nothing an app's server alone should read. */
  function windowView(loaded: Loaded) {
    const { s, app, state } = loaded;
    return {
      id: s.id,
      state,
      app: { id: app.id, name: app.name, theme: app.theme },
      packs: s.packs,
      alwaysSell: s.alwaysSell,
      returnUrl: s.returnUrl,
      ...paidPart(loaded),
    };
  }

  /** What the app's server reads with its key. Versioned: fields are added, never renamed. */
  function receipt({ s, state, purchase }: Loaded) {
    const paid = settled(purchase) ? purchase : undefined;
    return {
      version: 1,
      id: s.id,
      app: s.app,
      network: deps.network,
      reference: s.reference,
      openedBy: s.openedBy,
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
      sale:
        s.saleSignature && s.saleAmount !== null
          ? { amount: s.saleAmount.toString(), decimals: USDC_DECIMALS, mint, signature: s.saleSignature }
          : null,
      ...(s.continuedIn ? { continuedIn: s.continuedIn } : {}),
      claimedAt: s.claimedAt,
    };
  }

  async function judgeSale(
    s: StoredSession,
    purchase: CheckoutPurchase,
    signature: string,
  ): Promise<Refusal | { amount: bigint } | { pending: true }> {
    const card = purchase.card?.address;
    if (!card) return NOT_REVEALED;
    const read = await deps.readSale(signature);
    if (!read) return { pending: true };
    if (read.failed) return no(400, "SALE_FAILED", "This sale failed on chain.");
    if (!read.signers.includes(purchase.wallet))
      return no(400, "SALE_NOT_THIS_WALLET", "This sale was not signed by the wallet that bought the pack.");
    if (!read.instructions.some((ix) => CARD_PROGRAMS.includes(ix.program) && ix.accounts.includes(card)))
      return no(400, "SALE_NOT_THIS_CARD", "This transaction does not move this checkout's Card.");
    const amount = read.usdcChange[purchase.wallet] ?? 0n;
    if (amount <= 0n) return no(400, "SALE_PAID_NOTHING", "This sale paid the wallet no USDC.");
    const payers = Object.entries(read.usdcChange).filter(
      ([owner, change]) => change < 0n && owner !== purchase.wallet,
    );
    if (payers.length === 0 || payers.some(([owner]) => !deps.buybackPayers.includes(owner)))
      return no(400, "SALE_NOT_FROM_BUYBACK", "Only Collector Crypt's buyback may pay for this sale.");
    if (read.blockTime !== null && read.blockTime < s.createdAt / 1000 - CLOCK_SLACK_SECS)
      return no(400, "SALE_BEFORE_SESSION", "This sale happened before the checkout opened.");
    return { amount };
  }

  async function open(request: Request) {
    const tooMany = limited(openLimit, request);
    if (tooMany) return tooMany;
    const body = await readJson(request);
    if (!body) return refuse(no(400, "BAD_REQUEST", "The request is not JSON."));
    const app = typeof body.app === "string" ? appOf(body.app) : undefined;
    if (!app) return refuse(no(404, "UNKNOWN_APP", "No app is registered with this id."));
    const key = bearer(request);
    if (key !== undefined && !keyMatches(app, key)) return refuse(WRONG_KEY);
    if (typeof body.returnUrl !== "string" || !returnAllowed(app, body.returnUrl))
      return refuse(no(400, "RETURN_NOT_ALLOWED", "This return address is not one the app registered."));
    const reference = body.reference ?? null;
    if (reference !== null && (typeof reference !== "string" || reference.length > 128))
      return refuse(no(400, "BAD_REFERENCE", "reference must be text of at most 128 characters."));
    const s = store.open(
      {
        id: deps.newId(),
        app: app.id,
        reference,
        returnUrl: body.returnUrl,
        packs: app.packs,
        alwaysSell: app.alwaysSell,
        openedBy: key === undefined ? "window" : "app",
      },
      now(),
    );
    return json(201, { session: windowView((await load(s.id)) as Loaded) });
  }

  async function sold(id: string, signature: unknown): Promise<Response> {
    if (typeof signature !== "string" || !SIGNATURE.test(signature))
      return refuse(no(400, "BAD_REQUEST", "signature must be the sale's transaction signature."));
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state, purchase } = found;
    if (s.ended === "sold" && s.saleSignature === signature) return json(200, { session: windowView(found) });
    if (s.ended) return refuse(ENDED);
    if (state !== "revealed" || !purchase) return refuse(NOT_REVEALED);
    const usedBy = store.bySaleSignature(signature);
    if (usedBy && usedBy.id !== s.id)
      return refuse(no(409, "SALE_USED", "This sale already ended another checkout."));
    const judged = await judgeSale(s, purchase, signature);
    if ("pending" in judged) {
      if (s.pendingSale !== signature && !store.saleReported(s, signature, now())) return sold(id, signature);
      return json(202, {
        code: "SALE_PENDING",
        error: "The sale is not on chain yet. It is checked again on every read.",
        session: windowView((await load(id)) as Loaded),
      });
    }
    if (!("amount" in judged)) return refuse(judged);
    if (!store.end(s, "sold", now(), { signature, amount: judged.amount })) return sold(id, signature);
    return json(200, { session: windowView((await load(id)) as Loaded) });
  }

  async function keep(id: string): Promise<Response> {
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const { s, state } = found;
    if (s.ended === "kept") return json(200, { session: windowView(found) });
    if (s.ended) return refuse(ENDED);
    if (s.alwaysSell) return refuse(no(409, "KEEP_NOT_OFFERED", "This app always sells the Card."));
    if (state !== "revealed") return refuse(NOT_REVEALED);
    if (s.pendingSale) return refuse(no(409, "SALE_PENDING", "A sale of this Card is on its way."));
    if (!store.end(s, "kept", now())) return keep(id);
    return json(200, { session: windowView((await load(id)) as Loaded) });
  }

  async function waiting(id: string, request: Request): Promise<Response> {
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const wallet = new URL(request.url).searchParams.get("wallet") ?? "";
    if (!WALLET.test(wallet)) return refuse(no(400, "BAD_REQUEST", "wallet is required."));
    const list = [];
    for (const earlier of store.unfinished(found.app.id, now() - WAITING_FOR_MS)) {
      if (earlier.id === id) continue;
      const loaded = await load(earlier.id);
      if (!loaded || loaded.purchase?.wallet !== wallet) continue;
      if (loaded.state !== "paid" && loaded.state !== "revealed") continue;
      list.push({ id: earlier.id, state: loaded.state, card: loaded.purchase.card ?? undefined });
    }
    return json(200, { waiting: list });
  }

  async function continueInto(id: string, into: unknown): Promise<Response> {
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    const target = await load(into);
    const notWaiting = no(409, "NOT_WAITING", "That checkout has no paid pack waiting in this app.");
    if (!target || target.app.id !== found.app.id || target.s.id === id) return refuse(notWaiting);
    if (target.state !== "paid" && target.state !== "revealed") return refuse(notWaiting);
    if (found.s.continuedIn === target.s.id) return json(200, { session: windowView(found) });
    if (found.s.ended) return refuse(ENDED);
    if (found.purchase?.payment === "accepted" || settled(found.purchase))
      return refuse(no(409, "SESSION_PAID", "This checkout has its own pack."));
    if (!store.continuedIn(found.s, target.s.id, now())) return continueInto(id, into);
    return json(200, { session: windowView((await load(id)) as Loaded) });
  }

  async function forApp(id: string, request: Request): Promise<Loaded | Response> {
    const key = bearer(request);
    if (!key) return refuse(WRONG_KEY);
    const found = await load(id);
    if (!found) return refuse(NOT_FOUND);
    // Another app's key is refused as a wrong one: it learns nothing about whose session this is.
    if (!keyMatches(found.app, key)) return refuse(WRONG_KEY);
    return found;
  }

  async function claim(id: string, request: Request): Promise<Response> {
    const found = await forApp(id, request);
    if (found instanceof Response) return found;
    if (found.s.claimedAt !== null)
      return refuse(no(409, "ALREADY_CLAIMED", "This session was claimed before."), {
        receipt: receipt(found),
      });
    if (found.state !== "sold")
      return refuse(no(409, "NOT_SOLD", "Only a sold session can be claimed."), { receipt: receipt(found) });
    if (!store.claim(found.s, now())) return claim(id, request);
    return json(200, { receipt: receipt((await load(id)) as Loaded) });
  }

  /** Asked by the pack route before it reserves a pack for a checkout window: nothing is reserved when it refuses. */
  async function beforeReserve(id: unknown, packType: unknown): Promise<Refusal | undefined> {
    const found = await load(id);
    if (!found) return NOT_FOUND;
    if (found.s.ended) return ENDED;
    if (typeof packType !== "string" || !found.s.packs.includes(packType))
      return no(400, "PACK_NOT_OFFERED", "This app does not offer this pack.");
    if (found.purchase?.payment === "accepted")
      return no(409, "SESSION_PAYING", "This checkout's payment is on its way.");
    if (settled(found.purchase)) return no(409, "SESSION_PAID", "This checkout's pack is already paid for.");
    return undefined;
  }

  /** Records the purchase the pack route just reserved as this session's pack. */
  async function bindPurchase(id: string, purchaseId: string): Promise<Refusal | undefined> {
    const s = store.get(id);
    if (!s) return NOT_FOUND;
    return store.bind(s, purchaseId, now())
      ? undefined
      : no(409, "SESSION_CHANGED", "This checkout changed meanwhile. Try again.");
  }

  return {
    beforeReserve,
    bindPurchase,
    async handle(request: Request): Promise<Response> {
      const parts = new URL(request.url).pathname.split("/").filter(Boolean);
      if (parts[0] !== "api" || parts[1] !== "checkout" || parts[2] !== "sessions" || parts.length > 5)
        return refuse(no(404, "NOT_FOUND", "Not found."));
      const [id, action] = [parts[3], parts[4]];
      const get = request.method === "GET";
      if (!id) return request.method === "POST" ? open(request) : refuse(no(405, "METHOD", "Use POST."));
      const tooMany = limited(get ? readLimit : changeLimit, request);
      if (tooMany) return tooMany;
      if (get && !action) {
        const found = await load(id);
        return found ? json(200, { session: windowView(found) }) : refuse(NOT_FOUND);
      }
      if (get && action === "waiting") return waiting(id, request);
      if (get && action === "result") {
        const found = await forApp(id, request);
        return found instanceof Response ? found : json(200, { receipt: receipt(found) });
      }
      if (request.method === "POST") {
        if (action === "sold") return sold(id, (await readJson(request))?.signature);
        if (action === "keep") return keep(id);
        if (action === "continue") return continueInto(id, (await readJson(request))?.into);
        if (action === "claim") return claim(id, request);
      }
      return refuse(no(404, "NOT_FOUND", "Not found."));
    },
  };
}
