import type { CollectorCryptSettleQuote } from "@card-margin/sdk";
import { address } from "@solana/kit";

/** Why Collector Crypt gave no Quote, by what the Settle Bot should do about it. */
export type QuoteFailure =
  | "api-down"
  | "rate-limited"
  | "insufficient-float"
  | "card-invalid"
  | "not-owner"
  | "signer-mismatch"
  | "rejected"
  /** Too many requests are already waiting: this one was not sent. */
  | "busy";

export type QuoteOutcome =
  | { kind: "quote"; quote: CollectorCryptSettleQuote }
  | { kind: "unavailable"; cause: QuoteFailure; status: number; detail: string };

export type WindowOutcome =
  | { kind: "window"; windowEnd: bigint; price: bigint }
  | { kind: "no-buyback" }
  | { kind: "busy" }
  | { kind: "unreachable"; detail: string };

export interface CollectorCrypt {
  /** The end of a Card's Buyback Window (`buybackExpiresAt`) and its current Buyback Price. */
  buybackWindow(card: string): Promise<WindowOutcome>;
  /** A Quote for `custody` as the seller: Collector Crypt issues one to the Card's current holder only. */
  requestQuote(input: { card: string; custody: string; sellerProgram: string }): Promise<QuoteOutcome>;
}

/** `buybackExpiresAt` is ISO 8601 with milliseconds; the end of the window is that second, rounded down. */
export function parseBuybackExpiry(iso: unknown): bigint | null {
  if (typeof iso !== "string") return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : BigInt(Math.floor(ms / 1_000));
}

/**
 * Names a failed `POST /api/buyback` from its HTTP status and body. The docs list NOT_OWNER (403), INSUFFICIENT_FLOAT
 * (503), QUOTE_SIGNER_MISMATCH (503) and CARD_INVALID (409); the body is searched for those names so a changed JSON
 * shape still classifies. Status 0 means the request never got an answer.
 */
export function classifyQuoteFailure(status: number, body: string): QuoteFailure {
  const text = body.toUpperCase();
  if (text.includes("INSUFFICIENT_FLOAT")) return "insufficient-float";
  if (text.includes("CARD_INVALID")) return "card-invalid";
  if (text.includes("NOT_OWNER")) return "not-owner";
  if (text.includes("QUOTE_SIGNER_MISMATCH")) return "signer-mismatch";
  if (status === 429) return "rate-limited";
  if (status === 0 || status >= 500) return "api-down";
  return "rejected";
}

const DIGITS = /^\d{1,20}$/;
const U64_MAX = 2n ** 64n - 1n;
const ADDRESS_FIELDS = ["destinationOwner", "treasury", "quoteMarker", "rentVault"] as const;

const isAddress = (value: unknown): boolean => {
  try {
    address(value as string);
    return true;
  } catch {
    return false;
  }
};

/**
 * The `quote` object of a response, if every field `settle` passes on is valid: whole numbers inside u64, real addresses,
 * a unix time. Anything else is not a Quote, so a malformed answer can never reach a transaction builder and throw there.
 */
export function readQuote(body: unknown): CollectorCryptSettleQuote | null {
  const quote = (body as { quote?: Record<string, unknown> } | null)?.quote;
  if (!quote || typeof quote !== "object") return null;
  for (const field of ["price", "quoteId"] as const) {
    const value = quote[field];
    if (typeof value !== "string" || !DIGITS.test(value) || BigInt(value) > U64_MAX) return null;
  }
  if (typeof quote.memo !== "string") return null;
  for (const field of ADDRESS_FIELDS) if (!isAddress(quote[field])) return null;
  if (!Number.isSafeInteger(quote.expiresAt)) return null;
  const instruction = quote.ed25519Instruction as { programId?: unknown; data?: unknown } | undefined;
  if (typeof instruction?.programId !== "string" || typeof instruction.data !== "string") return null;
  return quote as unknown as CollectorCryptSettleQuote;
}

export interface CollectorCryptOptions {
  baseUrl: string;
  fetch?: typeof fetch;
  /** Least time between two requests from this process. */
  minGapMs?: number;
  timeoutMs?: number;
  /** Most requests waiting or in flight at once; further ones are refused as `busy`. Default 20. */
  maxQueue?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export function createCollectorCrypt(options: CollectorCryptOptions): CollectorCrypt {
  const base = options.baseUrl.replace(/\/+$/, "");
  const fetchFn = options.fetch ?? fetch;
  const minGapMs = options.minGapMs ?? 1_000;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxQueue = options.maxQueue ?? 20;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  // One request at a time, with a gap after the last one: no loop in this service can hammer the API.
  let queue: Promise<unknown> = Promise.resolve();
  let lastAt = Number.NEGATIVE_INFINITY;
  let pending = 0;
  const request = (url: string, init?: RequestInit) => {
    const run = async () => {
      const wait = lastAt + minGapMs - now();
      if (wait > 0) await sleep(wait);
      lastAt = now();
      try {
        const response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
        return { status: response.status, text: await response.text() };
      } catch (error) {
        return { status: 0, text: error instanceof Error ? error.message : String(error) };
      }
    };
    if (pending >= maxQueue) return Promise.resolve(null);
    pending++;
    const result = queue.then(run, run).finally(() => {
      pending--;
    });
    queue = result;
    return result;
  };

  return {
    async buybackWindow(card) {
      const answer = await request(`${base}/api/buyback/available?nft=${card}`);
      if (!answer) return { kind: "busy" };
      const { status, text } = answer;
      if (status !== 200) return { kind: "unreachable", detail: `HTTP ${status}: ${text.slice(0, 200)}` };
      let body: { available?: unknown; amount?: unknown; buybackExpiresAt?: unknown };
      try {
        body = JSON.parse(text);
      } catch {
        return { kind: "unreachable", detail: `unreadable body: ${text.slice(0, 200)}` };
      }
      if (body.available !== true) return { kind: "no-buyback" };
      const windowEnd = parseBuybackExpiry(body.buybackExpiresAt);
      if (windowEnd === null || !Number.isInteger(body.amount)) {
        return { kind: "unreachable", detail: `unreadable buyback fields: ${text.slice(0, 200)}` };
      }
      return { kind: "window", windowEnd, price: BigInt(body.amount as number) };
    },

    async requestQuote({ card, custody, sellerProgram }) {
      const answer = await request(`${base}/api/buyback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ playerAddress: custody, nftAddress: card, sellerProgram }),
      });
      if (!answer)
        return { kind: "unavailable", cause: "busy", status: 0, detail: "the request queue is full" };
      const { status, text } = answer;
      if (status === 200) {
        let quote: CollectorCryptSettleQuote | null = null;
        try {
          quote = readQuote(JSON.parse(text));
        } catch {
          // falls through to the unreadable case
        }
        if (quote) return { kind: "quote", quote };
        return {
          kind: "unavailable",
          cause: "api-down",
          status,
          detail: `unreadable Quote: ${text.slice(0, 200)}`,
        };
      }
      return {
        kind: "unavailable",
        cause: classifyQuoteFailure(status, text),
        status,
        detail: text.slice(0, 300),
      };
    },
  };
}
