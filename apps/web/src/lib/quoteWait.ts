/**
 * Collector Crypt keeps one Quote per Custody and Card for 10 minutes and hands the same one back to every ask, and the
 * Attestor refuses a Quote with under `ATTESTOR_QUOTE_FLOOR_SECS` left. So a borrow that is handed a Quote close to its end
 * waits until it has expired and asks again: Collector Crypt then issues a fresh one.
 *
 * Collector Crypt answers 403 NOT_OWNER for a Custody that does not hold the Card yet, so the Quote itself can only be asked
 * for after the Deposit. Before it, the browser goes by the last Quote it was handed for that Card.
 */

import { NETWORK } from "./config";

export const ATTESTOR_QUOTE_FLOOR_SECS = 60;
export const QUOTE_READY_SECS = ATTESTOR_QUOTE_FLOOR_SECS + 30;
export const DEPOSIT_ALLOWANCE_SECS = 30;
export const FRESH_AFTER_SECS = 2;
const SHORTEST_WAIT_MS = 3_000;

export const custodyQuoteKey = (card: string) => `kasor:custody-quote:${NETWORK}:${card}`;

export function keepCustodyQuote(card: string, expiresAt: number): void {
  try {
    localStorage.setItem(custodyQuoteKey(card), String(expiresAt));
  } catch {}
}

export function keptCustodyQuoteExpiry(card: string, nowSecs: number): number | undefined {
  try {
    const kept = Number(localStorage.getItem(custodyQuoteKey(card)));
    if (Number.isSafeInteger(kept) && kept > nowSecs) return kept;
    localStorage.removeItem(custodyQuoteKey(card));
  } catch {}
  return undefined;
}

export function freshQuoteAt(
  expiresAt: number,
  nowMs: number,
  needSecs: number,
  offsetMs = 0,
): number | undefined {
  if (expiresAt * 1000 - offsetMs - nowMs >= needSecs * 1000) return undefined;
  return freshQuoteReadyAt(expiresAt, nowMs, offsetMs);
}

export function freshQuoteReadyAt(expiresAt: number, nowMs: number, offsetMs = 0): number {
  return Math.max((expiresAt + FRESH_AFTER_SECS) * 1000 - offsetMs, nowMs + SHORTEST_WAIT_MS);
}

export function serverClockOffset(
  dateHeader: string | null,
  sentMs: number,
  receivedMs: number,
): number | undefined {
  const server = dateHeader ? Date.parse(dateHeader) : Number.NaN;
  if (!Number.isFinite(server)) return undefined;
  return server + 500 - (sentMs + receivedMs) / 2;
}

let serverOffsetMs = 0;

export function noteServerClock(dateHeader: string | null, sentMs: number, receivedMs: number): void {
  serverOffsetMs = serverClockOffset(dateHeader, sentMs, receivedMs) ?? serverOffsetMs;
}

export type QuoteClock = {
  now: () => number;
  offsetMs?: () => number;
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
