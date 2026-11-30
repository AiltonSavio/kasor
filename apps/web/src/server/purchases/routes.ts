// The HTTP face of pack purchases (ticket 61), kept apart from the Next route files so it can be tested with a fake
// service and a fake Collector Crypt. `generatePack` and `submitTransaction` no longer forward what the browser sent:
// the server builds the request, checks the answer and forwards only transactions it issued. `openPack` is gone from
// the proxy: only the server opens packs.
import type { Network } from "@/lib/config";
import { createLimiter, limitMessage } from "@/server/limiter";
import { carriesPackMemo, messageHashOf, signaturesVerify } from "./packTx";
import type { PurchaseService } from "./service";

const MAX_BODY_BYTES = 16 * 1024;
/** How long a sale transaction this server issued may be submitted (a Quote lives ten minutes). */
const SALE_MS = 3_600_000;
const ID = /^[0-9a-f]{32}$/;

export type PackRouteDeps = {
  network: Network;
  ccApi: string;
  /** "sell" for starting a purchase; "read" for what is already recorded, which a pause on new sales does not hide. */
  purchases: (
    use?: "sell" | "read",
  ) => { service: PurchaseService } | { paused: string; configured?: boolean };
  fetchFn?: typeof fetch;
  now?: () => number;
  /** Binds the reservation's referral code to the Purchase it made (ticket 43). */
  bindReferral?: (input: { ref: unknown; wallet: string; purchaseId: string }) => void;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
/**
 * `pending`: "none" when this server has no purchase file at all, so nothing can be waiting in it; "unknown" when it has
 * one it cannot use right now. A browser treats the first as an empty list and the second as not knowing.
 */
const pausedReply = (pending: "none" | "unknown") =>
  json(503, { error: "Packs are paused for now. Try again later.", code: "PACKS_PAUSED", pending });

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "unknown";
}

async function readBody(request: Request): Promise<{ text: string } | { status: number }> {
  // refused on its declared size before a byte is read, and cut off at the cap while reading: a body with no declared
  // size, or one that lied, never fills memory
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return { status: 413 };
  const reader = request.body?.getReader();
  if (!reader) return { text: "" };
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return { status: 413 };
    }
    chunks.push(value);
  }
  return { text: Buffer.concat(chunks).toString("utf8") };
}

function parse(text: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export function createPackRoutes(deps: PackRouteDeps) {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.now ?? Date.now;
  const reserveLimit = createLimiter({ windowMs: 60_000, max: 10, now });
  const submitLimit = createLimiter({ windowMs: 60_000, max: 30, now });
  const readLimit = createLimiter({ windowMs: 60_000, max: 120, now });
  /** Sale transactions `buyback` returned through this server, by message hash. In memory: a restart costs a re-tap. */
  const issuedSales = new Map<string, number>();

  const limited = (limiter: ReturnType<typeof createLimiter>, request: Request) => {
    const hit = limiter.hit(clientIp(request));
    return hit.ok
      ? undefined
      : json(
          429,
          { error: limitMessage(hit.retryAfterSecs), code: "TOO_MANY" },
          { "retry-after": String(hit.retryAfterSecs) },
        );
  };

  async function forward(
    endpoint: string,
    body: string,
  ): Promise<{ status: number; text: string; type: string }> {
    const upstream = await fetchFn(`${deps.ccApi}/api/${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      cache: "no-store",
    });
    return {
      status: upstream.status,
      text: await upstream.text(),
      type: upstream.headers.get("content-type") ?? "application/json",
    };
  }
  const passOn = (answer: { status: number; text: string; type: string }) =>
    new Response(answer.text, { status: answer.status, headers: { "content-type": answer.type } });

  function rememberSale(text: string) {
    const serialized = parse(text)?.serializedTransaction;
    if (typeof serialized !== "string") return; // a Quote, or a refusal: nothing to submit later
    try {
      const at = now();
      for (const [hash, issuedAt] of issuedSales) if (issuedAt < at - SALE_MS) issuedSales.delete(hash);
      issuedSales.set(messageHashOf(new Uint8Array(Buffer.from(serialized, "base64"))), at);
    } catch {
      // not a transaction
    }
  }

  async function submit(request: Request): Promise<Response> {
    const tooMany = limited(submitLimit, request);
    if (tooMany) return tooMany;
    const read = await readBody(request);
    if ("status" in read) return json(413, { error: "The request is too large.", code: "TOO_LARGE" });
    const body = parse(read.text);
    if (!body) return json(400, { error: "The request is not JSON.", code: "BAD_REQUEST" });
    const signed = body.signedTransaction;

    let saleHash: string | undefined;
    let bytes: Uint8Array | undefined;
    if (typeof signed === "string") {
      try {
        bytes = new Uint8Array(Buffer.from(signed, "base64"));
        const hash = messageHashOf(bytes);
        // a Purchase's bytes are never a sale, whatever else returned them
        const pack = deps.purchases("read");
        const isPurchase = "service" in pack && pack.service.isPurchase(hash);
        // nor are bytes that carry a pack memo, which holds even when the purchase file cannot be read
        if (!isPurchase && !carriesPackMemo(bytes) && (issuedSales.get(hash) ?? 0) >= now() - SALE_MS)
          saleHash = hash;
      } catch {
        // the service refuses it
      }
    }
    if (saleHash && bytes) {
      if (body.network !== undefined && body.network !== deps.network) {
        return json(400, { error: `This server is on ${deps.network}.`, code: "WRONG_NETWORK" });
      }
      if (!signaturesVerify(bytes)) {
        return json(400, { error: "The sale is not signed.", code: "BAD_SIGNATURE" });
      }
      return passOn(await forward("submitTransaction", JSON.stringify({ signedTransaction: signed })));
    }

    const p = deps.purchases();
    if ("paused" in p) return pausedReply(p.configured ? "unknown" : "none");
    const reply = await p.service.submit({ signedTransaction: signed, network: body.network });
    return json(reply.status, reply.body);
  }

  return {
    /** `POST /api/cc/<endpoint>` */
    async cc(endpoint: string, request: Request): Promise<Response> {
      if (endpoint === "generatePack") {
        const p = deps.purchases();
        if ("paused" in p) return pausedReply(p.configured ? "unknown" : "none");
        const tooMany = limited(reserveLimit, request);
        if (tooMany) return tooMany;
        const read = await readBody(request);
        if ("status" in read) return json(413, { error: "The request is too large.", code: "TOO_LARGE" });
        const body = parse(read.text);
        if (!body) return json(400, { error: "The request is not JSON.", code: "BAD_REQUEST" });
        const reply = await p.service.reserve({
          playerAddress: body.playerAddress,
          packType: body.packType,
          price: body.price,
          network: body.network,
          attempt: body.attempt,
          holder: request.headers.get("x-kasor-holder"),
        });
        const purchase = (reply.body as { purchase?: { id?: unknown } } | undefined)?.purchase;
        if (
          reply.status === 200 &&
          typeof purchase?.id === "string" &&
          typeof body.playerAddress === "string"
        ) {
          try {
            deps.bindReferral?.({ ref: body.ref, wallet: body.playerAddress, purchaseId: purchase.id });
          } catch (error) {
            // a referral that cannot be written never stops a sale
            console.error(JSON.stringify({ level: "error", msg: "referral-bind", error: String(error) }));
          }
        }
        return json(reply.status, reply.body);
      }
      if (endpoint === "submitTransaction") return submit(request);
      if (endpoint === "buyback" || endpoint === "buyback/available/bulk") {
        const answer = await forward(endpoint, await request.text());
        if (endpoint === "buyback" && answer.status === 200) rememberSale(answer.text);
        return passOn(answer);
      }
      return json(404, { error: "Not found" });
    },

    /** `GET /api/purchases?wallet=&network=[&before=<deliveredAt>:<id>]` */
    async list(request: Request): Promise<Response> {
      const p = deps.purchases("read");
      if ("paused" in p) return pausedReply(p.configured ? "unknown" : "none");
      const tooMany = limited(readLimit, request);
      if (tooMany) return tooMany;
      const params = new URL(request.url).searchParams;
      const wallet = params.get("wallet");
      if (params.get("network") !== deps.network) {
        return json(400, { error: `This server is on ${deps.network}.`, code: "WRONG_NETWORK" });
      }
      if (!wallet || wallet.length > 64)
        return json(400, { error: "wallet is required.", code: "BAD_REQUEST" });
      const [at, id] = (params.get("before") ?? "").split(":");
      const before = at && id && Number.isFinite(Number(at)) ? { deliveredAt: Number(at), id } : undefined;
      return json(200, p.service.list(wallet, before));
    },

    /** `GET /api/purchases/<id>?network=` */
    async byId(id: string, request: Request): Promise<Response> {
      const p = deps.purchases("read");
      if ("paused" in p) return pausedReply(p.configured ? "unknown" : "none");
      const tooMany = limited(readLimit, request);
      if (tooMany) return tooMany;
      if (new URL(request.url).searchParams.get("network") !== deps.network) {
        return json(400, { error: `This server is on ${deps.network}.`, code: "WRONG_NETWORK" });
      }
      const found = ID.test(id) ? p.service.byId(id) : undefined;
      return found ? json(200, found) : json(404, { error: "No such purchase.", code: "NOT_FOUND" });
    },

    /** `POST /api/purchases/cancel {id, network}` with the holder key in `x-kasor-holder` */
    async cancel(request: Request): Promise<Response> {
      const p = deps.purchases("read");
      if ("paused" in p) return pausedReply(p.configured ? "unknown" : "none");
      const tooMany = limited(submitLimit, request);
      if (tooMany) return tooMany;
      const read = await readBody(request);
      const body = "text" in read ? parse(read.text) : undefined;
      if (!body) return json(400, { error: "The request is not JSON.", code: "BAD_REQUEST" });
      const reply = p.service.cancel({
        id: body.id,
        network: body.network,
        holder: request.headers.get("x-kasor-holder"),
      });
      return json(reply.status, reply.body);
    },
  };
}
