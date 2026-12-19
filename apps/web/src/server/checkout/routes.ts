import { timingSafeEqual } from "node:crypto";

import { createLimiter, limitMessage } from "@/server/limiter";
import { visitorAddress } from "@/server/visitor";
import { type CheckoutApp, keyMatches } from "./apps";
import { CHECKOUT_OFF, type Refusal, refusal } from "./refusal";
import {
  type CheckoutDeps,
  CheckoutUnread,
  createCheckoutSessions,
  isApp,
  type Loaded,
  NOT_FOUND,
  type Outcome,
  PURCHASE_UNREAD,
  queryOutcome,
  sha256,
  WRONG_KEY,
  WRONG_SECRET,
} from "./session";
import type { PublicSession } from "./store";

export {
  ABANDON_AFTER_MS,
  type ChainAttempts,
  type CheckoutDeps,
  type CheckoutPurchase,
  type CheckoutSwaps,
  type OwnerRipRecord,
  type RipRecord,
  type SaleRead,
  type SwapRead,
} from "./session";

const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{32,90}$/;
const MAX_OPEN_BYTES = 192 * 1024;
const MAX_BODY_BYTES = 8 * 1024;
/** One Card's checkout, read by anyone: `GET /api/checkout/cards/<card>`. */
export const CARD_ORIGIN_PATH = /^\/api\/checkout\/cards\/([^/]+)$/;

const json = (status: number, body: unknown) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
const refuse = ({ status, ...body }: Refusal) => json(status, body);

const secretMatches = (s: PublicSession, secret: unknown) => {
  if (typeof secret !== "string" || !/^[0-9a-f]{64}$/.test(secret)) return false;
  return timingSafeEqual(Buffer.from(sha256(secret), "hex"), Buffer.from(s.secretHash, "hex"));
};

const TOO_LARGE = refusal(
  413,
  "TOO_LARGE",
  `A request with no App's key is at most ${MAX_BODY_BYTES / 1024} KiB.`,
);
const OPEN_TOO_LARGE = refusal(
  413,
  "TOO_LARGE",
  `An open request is at most ${MAX_OPEN_BYTES / 1024} KiB: give each image at most 64 KiB.`,
);

/** A JSON object of at most `max` characters; "too large" past it, nothing for anything else. */
async function readBody(
  request: Request,
  max: number,
): Promise<Record<string, unknown> | "too large" | undefined> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return "too large";
  const text = await request.text().catch(() => "");
  if (text.length > max) return "too large";
  try {
    const value = JSON.parse(text || "{}") as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

async function readJson(request: Request): Promise<Record<string, unknown> | undefined> {
  const body = await readBody(request, MAX_BODY_BYTES);
  return body === "too large" ? undefined : body;
}

const bearer = (request: Request) =>
  /^Bearer (\S{1,200})$/.exec(request.headers.get("authorization") ?? "")?.[1];

const appKeyMatches = (app: CheckoutApp, key: string | undefined) =>
  key !== undefined && keyMatches(app, key);

export function createCheckoutRoutes(deps: CheckoutDeps) {
  const sessions = createCheckoutSessions(deps);
  const { now } = deps;
  const { appOf, record, ownerRecord, beforeReserve, bindPurchase } = sessions;
  const openLimit = createLimiter({ windowMs: 60_000, max: 20, now });
  const changeLimit = createLimiter({ windowMs: 60_000, max: 60, now });
  const readLimit = createLimiter({ windowMs: 60_000, max: 240, now });
  const limited = (limiter: ReturnType<typeof createLimiter>, request: Request) => {
    const hit = limiter.hit(visitorAddress(request));
    return hit.ok ? undefined : refuse(refusal(429, "TOO_MANY", limitMessage(hit.retryAfterSecs)));
  };

  function reply(result: Outcome, status = 200) {
    if (result.outcome === "refused") {
      const { outcome: _, ...reason } = result;
      return refuse(reason);
    }
    const { outcome, ...body } = result;
    switch (outcome) {
      case "pending":
        return json(202, body);
      case "done":
        return json(status, body);
    }
  }
  async function open(request: Request) {
    const tooMany = limited(openLimit, request);
    if (tooMany) return tooMany;
    if (!sessions.available()) return refuse(CHECKOUT_OFF);
    // Only an App's server, with its key, sends a look and its images; anything else is read as small as before.
    const keyed = request.headers.has("authorization");
    const body = await readBody(request, keyed ? MAX_OPEN_BYTES : MAX_BODY_BYTES);
    if (body === "too large") return refuse(keyed ? OPEN_TOO_LARGE : TOO_LARGE);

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
      return reply(await sessions.openPublic(body), 201);
    }
    const app = typeof body.app === "string" ? appOf(body.app) : undefined;
    if (!app) return refuse(refusal(404, "UNKNOWN_APP", "No app is registered with this id."));
    const key = bearer(request);
    if (!appKeyMatches(app, key)) return refuse(WRONG_KEY);

    return reply(await sessions.openApp(app, body), 201);
  }
  async function rips(request: Request): Promise<Response> {
    const app = appOf(new URL(request.url).searchParams.get("app") ?? "");
    const key = bearer(request);
    if (!app || !appKeyMatches(app, key)) return refuse(WRONG_KEY);
    return json(200, await sessions.rips(app.id));
  }

  async function forApp(id: string, request: Request, claim: boolean) {
    const key = bearer(request);
    if (!key) return refuse(WRONG_KEY);
    const checkout = sessions.lookup(id);
    if (!checkout?.app) return refuse(NOT_FOUND);
    if (!appKeyMatches(checkout.app, key)) return refuse(WRONG_KEY);
    const found = await checkout.refresh();
    if (!isApp(found)) return refuse(NOT_FOUND);
    return claim ? reply(await sessions.claim(found)) : json(200, { receipt: sessions.receipt(found) });
  }

  const approval = (body?: Record<string, unknown>) =>
    typeof body?.approvalId === "string" ? body.approvalId : undefined;
  async function change(id: string, action: string, request: Request) {
    const idAware = request.headers.get("x-kasor-approval") === "1";
    type Move = (session: Loaded) => Promise<Outcome>;
    const authorized = async (parse: (body: Record<string, unknown> | undefined) => Move | Refusal) => {
      const body = await readJson(request);
      const checkout = sessions.lookup(id);
      if (checkout && checkout.s.kind !== "app" && !secretMatches(checkout.s, body?.secret))
        return refuse(WRONG_SECRET);
      const move = parse(body);
      if (typeof move !== "function") return refuse(move);
      if (["cancel-approval", "sell-quote", "sell", "swap-quote", "swap"].includes(action)) {
        if (!checkout) return refuse(await sessions.reconcileRevoked(id));
        if (
          checkout.app &&
          request.headers.has("authorization") &&
          !appKeyMatches(checkout.app, bearer(request))
        )
          return refuse(WRONG_KEY);
      }
      if (!checkout) return refuse(NOT_FOUND);
      return reply(await move(await checkout.refresh()));
    };
    switch (action) {
      case "claim":
        return forApp(id, request, true);
      case "continue":
        return reply(await sessions.continueInto(id, (await readJson(request))?.into));
      case "keep":
        return authorized(() => sessions.keep);
      case "keep-usdc":
        return authorized(() => sessions.keepUsdc);
      case "swap-quote":
        return authorized((body) => (found) => sessions.swapQuote(found, approval(body), idAware));
      case "cancel-approval":
        return authorized((body) => (found) => sessions.cancelApproval(found, approval(body)));
      case "sell-quote":
        return authorized(
          (body) => (found) => sessions.sellQuote(found, body?.sellFor === "usdc", approval(body), idAware),
        );
      case "sold":
        return authorized((body) => {
          const signature = body?.signature;
          if (typeof signature !== "string" || !SIGNATURE.test(signature))
            return refusal(400, "BAD_REQUEST", "signature must be the sale's transaction signature.");
          return (found) => sessions.reportSold(found, signature, body?.sellFor === "token");
        });
      case "swap":
      case "sell":
        return authorized((body) => {
          const signed = body?.signedTransaction;
          if (typeof signed !== "string" || signed.length > MAX_BODY_BYTES)
            return refusal(
              400,
              "BAD_REQUEST",
              `signedTransaction must be the signed ${action === "sell" ? "sale" : "swap"}, in base64.`,
            );
          const send = action === "swap" ? sessions.sendSwap : sessions.sendSale;
          return (found) => send(found, signed, approval(body));
        });
      default:
        return refuse(refusal(404, "NOT_FOUND", "Not found."));
    }
  }

  return {
    beforeReserve,
    bindPurchase,
    record,
    ownerRecord,
    async handle(request: Request): Promise<Response> {
      try {
        return await answer(request);
      } catch (error) {
        if (error instanceof CheckoutUnread) return refuse(PURCHASE_UNREAD);
        throw error;
      }
    },
  };
  async function answer(request: Request): Promise<Response> {
    {
      const { pathname, searchParams } = new URL(request.url);
      const wallet = searchParams.get("wallet") ?? "";
      const parts = pathname.split("/").filter(Boolean);
      if (request.method === "GET" && pathname === "/api/checkout/discovery") {
        return limited(readLimit, request) ?? json(200, { mostOpened: await sessions.discovery() });
      }
      const card = CARD_ORIGIN_PATH.exec(pathname)?.[1];
      if (card !== undefined) {
        if (request.method !== "GET") return refuse(refusal(405, "METHOD", "Use GET."));
        return limited(readLimit, request) ?? reply(queryOutcome(await sessions.cardOrigin(card)));
      }
      if (parts[0] === "api" && parts[1] === "checkout" && parts[2] === "rips" && parts.length === 3) {
        if (request.method !== "GET") return refuse(refusal(405, "METHOD", "Use GET."));
        return limited(readLimit, request) ?? rips(request);
      }
      if (parts[0] === "api" && parts[1] === "checkout" && parts[2] === "cards" && parts.length === 3) {
        if (request.method !== "GET") return refuse(refusal(405, "METHOD", "Use GET."));
        return limited(readLimit, request) ?? reply(queryOutcome(await sessions.cardsOf(wallet)));
      }
      if (parts[0] !== "api" || parts[1] !== "checkout" || parts[2] !== "sessions" || parts.length > 5)
        return refuse(refusal(404, "NOT_FOUND", "Not found."));
      const [id, action] = [parts[3], parts[4]];
      const get = request.method === "GET";
      if (!id) {
        if (request.method === "POST") return open(request);
        if (get) return limited(readLimit, request) ?? reply(queryOutcome(await sessions.ofWallet(wallet)));
        return refuse(refusal(405, "METHOD", "Use POST."));
      }
      const tooMany = limited(get ? readLimit : changeLimit, request);
      if (tooMany) return tooMany;

      if (get && (!action || action === "waiting" || action === "deposit-token")) {
        const found = await sessions.refresh(id);
        if (!found) return refuse(NOT_FOUND);
        if (action === "waiting") return reply(queryOutcome(await sessions.refreshWaiting(found, wallet)));
        if (action === "deposit-token")
          return reply(queryOutcome(await sessions.depositToken(found, searchParams.get("amount") ?? "")));
        return json(200, { session: sessions.read(found) });
      }
      if (get && action === "result") return forApp(id, request, false);
      if (request.method === "POST" && action) return change(id, action, request);
      return refuse(refusal(404, "NOT_FOUND", "Not found."));
    }
  }
}
