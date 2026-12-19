import type { Network } from "@/lib/config";
import { SALES_PAUSED } from "@/lib/salePaused";
import { logMessageMismatch, saleTrace } from "@/server/checkout/messageMismatch";
import { CHECKOUT_OFF, type Refusal } from "@/server/checkout/refusal";
import { blockhashOf, walletAdditions, walletChanged } from "@/server/checkout/walletAdditions";
import { createLimiter, limitMessage } from "@/server/limiter";
import type { SalePaused } from "@/server/saleAllowance";
import { type VaultApi, vaultApi } from "@/server/vaultApi";
import { visitorAddress } from "@/server/visitor";
import { carriesPackMemo, messageHashOf, signaturesVerify } from "./packTx";
import type { PurchaseService } from "./service";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_SALE_DIAGNOSTICS = 200;
const MAX_TRANSACTION_BYTES = 1232;
const SALE_MS = 3_600_000;
const ID = /^[0-9a-f]{32}$/;

export type PackRouteDeps = {
  network: Network;
  purchases: (
    /** `reserve` makes a new Pack; `sell` takes a reserved Pack's payment; `read` only reads. */
    use?: "reserve" | "sell" | "read",
  ) => { service: PurchaseService } | { paused: string; configured?: boolean };
  /** The vault's API; the server's own (with the partner key) by default. */
  vault?: VaultApi;
  now?: () => number;
  bindReferral?: (input: { ref: unknown; wallet: string; purchaseId: string }) => void;
  /** Whether the buyback's allowance cannot pay a sale at this price now (`saleAllowance`'s `pauses`). */
  salePaused?: SalePaused;
  /** The pack checkout, asked about a reservation a checkout window makes; undefined when it is off on this server. */
  checkout?: () => CheckoutGate | undefined;
};

export type CheckoutGate = {
  beforeReserve(session: unknown, packType: unknown, wallet: unknown): Promise<Refusal | undefined>;
  /** `created` is false for a replayed attempt, whose purchase an earlier request reserved. */
  bindPurchase(
    session: string,
    purchaseId: string,
    created: boolean,
    packType: unknown,
  ): Promise<Refusal | undefined>;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
const pausedReply = (pending: "none" | "unknown") =>
  json(503, { error: "Packs are paused for now. Try again later.", code: "PACKS_PAUSED", pending });

async function readBody(request: Request): Promise<{ text: string } | { status: number }> {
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

/** A USDC figure in base units as Collector Crypt writes it, a whole number or its digits; undefined otherwise. */
const units = (v: unknown) =>
  (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) || (typeof v === "string" && /^\d+$/.test(v))
    ? BigInt(v)
    : undefined;

/** Collector Crypt's bulk price read, each Card the buyback's allowance cannot pay marked `salePaused`. */
async function markPausedSales(text: string, paused: SalePaused): Promise<string> {
  const body = parse(text);
  if (!Array.isArray(body?.results)) return text;
  const results = await Promise.all(
    body.results.map(async (entry) => {
      const r = entry as Record<string, unknown>;
      const price = r?.available === true ? units(r.amount) : undefined;
      return price !== undefined && (await paused(price)) ? { ...r, salePaused: true } : entry;
    }),
  );
  return JSON.stringify({ ...body, results });
}

export function createPackRoutes(deps: PackRouteDeps) {
  const vault = deps.vault ?? vaultApi();
  const now = deps.now ?? Date.now;
  const reserveLimit = createLimiter({ windowMs: 60_000, max: 10, now });
  const submitLimit = createLimiter({ windowMs: 60_000, max: 30, now });
  const readLimit = createLimiter({ windowMs: 60_000, max: 120, now });
  const issuedSales = new Map<string, number>();
  /** The last sales issued, by message hash: to accept or name what a wallet changed, and to diagnose the rest. */
  type SaleDiagnostic = { issuedAt: number; serialized: string; trace: string; blockhash?: string };
  const diagnostics = new Map<string, SaleDiagnostic>();

  /**
   * The one sale issued within the hour that a signed transaction is, changed by the wallet (the checkout's rule,
   * `walletAdditions`), with the rule's verdict; undefined when it is none of them, or more than one.
   */
  function changedSale(bytes: Uint8Array) {
    const blockhash = blockhashOf(bytes);
    const cutoff = now() - SALE_MS;
    const found = [...diagnostics].flatMap(([issuedHash, d]) => {
      if (!blockhash || d.issuedAt < cutoff || d.blockhash !== blockhash) return [];
      const verdict = walletAdditions(Buffer.from(d.serialized, "base64"), bytes, deps.network);
      return "refused" in verdict && !verdict.fromIssue ? [] : [{ issuedHash, offer: d.serialized, verdict }];
    });
    return found.length === 1 ? found[0] : undefined;
  }

  // Unlike checkout, the proxy receives no session or purchase id. Never guess between two issues.
  function diagnoseUnknown(bytes: Uint8Array, submittedMessageHash: string) {
    const trace = saleTrace(bytes);
    if (!trace) return;
    const cutoff = now() - SALE_MS;
    let match: [string, SaleDiagnostic] | undefined;
    for (const entry of diagnostics) {
      if (entry[1].issuedAt < cutoff || entry[1].trace !== trace) continue;
      if (match) {
        match = undefined;
        break;
      }
      match = entry;
    }
    logMessageMismatch(
      "UNKNOWN_TRANSACTION",
      { issuedMessageHash: match?.[0], submittedMessageHash },
      match?.[1].serialized,
      bytes,
    );
  }

  const limited = (limiter: ReturnType<typeof createLimiter>, request: Request) => {
    const hit = limiter.hit(visitorAddress(request));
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
    const upstream = await vault(`/api/${endpoint}`, {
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
    if (typeof serialized !== "string") return;
    try {
      const at = now();
      for (const [hash, issuedAt] of issuedSales) if (issuedAt < at - SALE_MS) issuedSales.delete(hash);
      const bytes = new Uint8Array(Buffer.from(serialized, "base64"));
      const hash = messageHashOf(bytes);
      issuedSales.set(hash, at);

      if (bytes.length > MAX_TRANSACTION_BYTES) return;
      const trace = saleTrace(bytes);
      if (!trace) return;
      diagnostics.delete(hash);
      if (diagnostics.size >= MAX_SALE_DIAGNOSTICS) {
        const oldest = diagnostics.keys().next();
        if (!oldest.done) diagnostics.delete(oldest.value);
      }
      diagnostics.set(hash, {
        issuedAt: at,
        serialized: Buffer.from(bytes).toString("base64"),
        trace,
        blockhash: blockhashOf(bytes),
      });
    } catch {}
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
    let unknownHash: string | undefined;
    let changed: ReturnType<typeof changedSale>;
    let bytes: Uint8Array | undefined;
    if (typeof signed === "string") {
      try {
        bytes = new Uint8Array(Buffer.from(signed, "base64"));
        const hash = messageHashOf(bytes);
        const pack = deps.purchases("read");
        const isPurchase = "service" in pack && pack.service.isPurchase(hash);
        const sale = !isPurchase && !carriesPackMemo(bytes);
        const issued = sale && (issuedSales.get(hash) ?? 0) >= now() - SALE_MS;
        changed = sale && !issued ? changedSale(bytes) : undefined;
        if (issued || changed) saleHash = hash;
        else if (!isPurchase) unknownHash = hash;
      } catch {}
    }
    if (changed && saleHash && bytes) {
      const refused =
        "refused" in changed.verdict
          ? changed.verdict.refused
          : signaturesVerify(bytes)
            ? undefined
            : // Collector Crypt signs its sale before the wallet does, so its signature cannot cover a change.
              "a signature does not cover the changed message";
      if (refused) {
        logMessageMismatch(
          "WALLET_CHANGED",
          { issuedMessageHash: changed.issuedHash, submittedMessageHash: saleHash },
          changed.offer,
          bytes,
          refused,
        );
        const answer = walletChanged("sale");
        return json(answer.status, { error: answer.error, code: answer.code });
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
    const reply = await p.service.submit({
      signedTransaction: signed,
      network: body.network,
      purchase: body.purchase,
    });
    if (
      unknownHash &&
      bytes &&
      (reply.body as { code?: string } | null)?.code === "UNKNOWN_TRANSACTION" &&
      !carriesPackMemo(bytes)
    )
      diagnoseUnknown(bytes, unknownHash);
    return json(reply.status, reply.body);
  }

  return {
    async cc(endpoint: string, request: Request): Promise<Response> {
      if (endpoint === "generatePack") {
        const p = deps.purchases("reserve");
        if ("paused" in p) return pausedReply(p.configured ? "unknown" : "none");
        const tooMany = limited(reserveLimit, request);
        if (tooMany) return tooMany;
        const read = await readBody(request);
        if ("status" in read) return json(413, { error: "The request is too large.", code: "TOO_LARGE" });
        const body = parse(read.text);
        if (!body) return json(400, { error: "The request is not JSON.", code: "BAD_REQUEST" });
        const holder = request.headers.get("x-kasor-holder");
        const session = body.checkout;
        if (typeof session !== "string" || !session)
          return json(400, { code: "TOKEN_REQUIRED", error: "Choose a token before opening a Pack." });
        if ("fundedBy" in body)
          return json(403, { code: "BORROW_UNAVAILABLE", error: "Borrowing for a new Pack is unavailable." });
        const checkout = deps.checkout?.();
        if (!checkout)
          return json(CHECKOUT_OFF.status, { error: CHECKOUT_OFF.error, code: CHECKOUT_OFF.code });
        const refused = await checkout.beforeReserve(session, body.packType, body.playerAddress);
        if (refused) return json(refused.status, { error: refused.error, code: refused.code });
        const reply = await p.service.reserve({
          playerAddress: body.playerAddress,
          packType: body.packType,
          price: body.price,
          network: body.network,
          attempt: body.attempt,
          holder,
        });
        const purchase = (reply.body as { purchase?: { id?: unknown } } | undefined)?.purchase;
        if (reply.status === 200 && typeof purchase?.id === "string") {
          const created = !reply.replayed;
          const unbound = await checkout.bindPurchase(session, purchase.id, created, body.packType);
          if (unbound) {
            // A replayed reservation is someone's earlier one: only a reservation this request made is taken back.
            if (created) p.service.cancel({ id: purchase.id, network: deps.network, holder });
            return json(unbound.status, { error: unbound.error, code: unbound.code });
          }
        }
        if (
          !reply.replayed &&
          reply.status === 200 &&
          typeof purchase?.id === "string" &&
          typeof body.playerAddress === "string"
        ) {
          try {
            deps.bindReferral?.({ ref: body.ref, wallet: body.playerAddress, purchaseId: purchase.id });
          } catch (error) {
            console.error(JSON.stringify({ level: "error", msg: "referral-bind", error: String(error) }));
          }
        }
        return json(reply.status, reply.body);
      }
      if (endpoint === "submitTransaction") return submit(request);
      if (endpoint === "buyback" || endpoint === "buyback/available/bulk") {
        const asked = await request.text();
        const answer = await forward(endpoint, asked);
        const paused = answer.status === 200 ? deps.salePaused : undefined;
        if (endpoint === "buyback/available/bulk")
          return passOn(paused ? { ...answer, text: await markPausedSales(answer.text, paused) } : answer);
        // A Custody Quote is checked against the allowance by the Attestor; a holder's own sale is checked here.
        const refund = units(parse(answer.text)?.refundAmount);
        if (
          paused &&
          parse(asked)?.sellerProgram === undefined &&
          refund !== undefined &&
          (await paused(refund))
        )
          return json(503, { code: "SALES_PAUSED", error: SALES_PAUSED });
        if (endpoint === "buyback" && answer.status === 200) rememberSale(answer.text);
        return passOn(answer);
      }
      return json(404, { error: "Not found" });
    },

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
