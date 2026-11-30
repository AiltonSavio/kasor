/**
 * Collector Crypt keeps one Quote per Custody and Card for 10 minutes and hands the same one back to every ask, and the
 * Attestor refuses a Quote with under `ATTESTOR_QUOTE_FLOOR_SECS` left. So a borrow that is handed a Quote close to its end
 * waits until it has expired and asks again: Collector Crypt then issues a fresh one.
 *
 * Collector Crypt answers 403 NOT_OWNER for a Custody that does not hold the Card yet, so the Quote itself can only be asked
 * for after the Deposit. Before it, the browser goes by the last Quote it was handed for that Card.
 */

import { NETWORK } from "./config";

/** The Attestor's own floor (`QUOTE_MIN_LIFETIME_SECS` in the service); a test keeps the two equal. */
export const ATTESTOR_QUOTE_FLOOR_SECS = 60;
/** What a Quote must have left when the run asks the Attestor with it: the floor and half a minute for the answer. */
export const QUOTE_READY_SECS = ATTESTOR_QUOTE_FLOOR_SECS + 30;
/** How long a Deposit may take, wallet included: a Quote known before it must outlast it too. */
export const DEPOSIT_ALLOWANCE_SECS = 30;
/** Asked for again this long after the old Quote's expiry, for the gap between Collector Crypt's clock and this one. */
export const FRESH_AFTER_SECS = 2;
/** The shortest wait before asking again, when a Quote is handed back already spent by this browser's clock. */
const SHORTEST_WAIT_MS = 3_000;

/** Where the expiry of the last Quote for a Card is kept: per network, as a Card's Quotes are. */
export const custodyQuoteKey = (card: string) => `card-margin:custody-quote:${NETWORK}:${card}`;

/** Keeps when the Quote Collector Crypt just handed out for this Card's Custody runs out (unix seconds). */
export function keepCustodyQuote(card: string, expiresAt: number): void {
  try {
    localStorage.setItem(custodyQuoteKey(card), String(expiresAt));
  } catch {
    // no storage: the run still waits for any spent Quote it is handed after the Deposit
  }
}

/** When the kept Quote for this Card runs out, while it has not; an expired one is forgotten. */
export function keptCustodyQuoteExpiry(card: string, nowSecs: number): number | undefined {
  try {
    const kept = Number(localStorage.getItem(custodyQuoteKey(card)));
    if (Number.isSafeInteger(kept) && kept > nowSecs) return kept;
    localStorage.removeItem(custodyQuoteKey(card));
  } catch {
    // no storage
  }
  return undefined;
}

/**
 * When a fresh Quote can be asked for, in this browser's ms, or undefined when one running out at `expiresAt` (unix seconds
 * on the servers' clock) still has `needSecs` left at `nowMs`. `offsetMs` is how far the servers' clock is ahead of this one.
 */
export function freshQuoteAt(
  expiresAt: number,
  nowMs: number,
  needSecs: number,
  offsetMs = 0,
): number | undefined {
  if (expiresAt * 1000 - offsetMs - nowMs >= needSecs * 1000) return undefined;
  return freshQuoteReadyAt(expiresAt, nowMs, offsetMs);
}

/** When Collector Crypt issues a fresh Quote in place of one running out at `expiresAt`, in this browser's ms. */
export function freshQuoteReadyAt(expiresAt: number, nowMs: number, offsetMs = 0): number {
  return Math.max((expiresAt + FRESH_AFTER_SECS) * 1000 - offsetMs, nowMs + SHORTEST_WAIT_MS);
}

/**
 * How far our server's clock is ahead of this browser's (ms), from the `Date` header of one of its answers: whole seconds, so
 * read as the middle of that second, against the middle of the request. Undefined when the header is missing or unreadable.
 */
export function serverClockOffset(
  dateHeader: string | null,
  sentMs: number,
  receivedMs: number,
): number | undefined {
  const server = dateHeader ? Date.parse(dateHeader) : Number.NaN;
  if (!Number.isFinite(server)) return undefined;
  return server + 500 - (sentMs + receivedMs) / 2;
}

/** The last offset read from our server's answers; 0 until one is read. The Attestor's floor is counted on that clock. */
let serverOffsetMs = 0;

/** Notes the server's clock from one of our own API's answers. */
export function noteServerClock(dateHeader: string | null, sentMs: number, receivedMs: number): void {
  serverOffsetMs = serverClockOffset(dateHeader, sentMs, receivedMs) ?? serverOffsetMs;
}

export type QuoteClock = {
  /** This browser's time, ms. */
  now: () => number;
  /** How far the servers' clock is ahead of `now` (ms); 0 when left out. */
  offsetMs?: () => number;
  /** Resolves after `ms`, or rejects with an AbortError when the signal stops the run. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
};

export const realClock: QuoteClock = {
  now: () => Date.now(),
  offsetMs: () => serverOffsetMs,
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      const stopped = () => reject(new DOMException("The borrow was stopped.", "AbortError"));
      if (signal?.aborted) return stopped();
      const t = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(t);
        stopped();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
};

export const isStopped = (e: unknown): boolean => e instanceof DOMException && e.name === "AbortError";
