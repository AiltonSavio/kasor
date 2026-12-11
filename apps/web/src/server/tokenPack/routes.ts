// How far the swap routes from USDC into a token reach: the largest of the given sale sizes Jupiter quotes within the
// impact limit, found with as few quotes as a binary search takes. Assumes a larger buy never moves the price less.

import { type JupiterGet, jupiterGet, quoteBuy, SwapBusy, SwapRefused } from "@/lib/tokenSwap";
import { definiteCache } from "../definiteCache";
import { type RouteReach, TOKEN_PACK_LIMITS } from "./eligibility";

/** The most quotes one check asks: enough for a binary search over 2,048 sizes. */
export const MAX_ROUTE_QUOTES = 12;

type Quoted =
  | { ok: true; at: number; out: bigint; impact: number }
  | { ok: false; at: number; reason: string };

class Busy extends Error {}

export function createRouteReader(deps: { get?: JupiterGet; now?: () => number } = {}) {
  const get = deps.get ?? jupiterGet;
  const now = deps.now ?? Date.now;
  const quotes = definiteCache<Quoted>(TOKEN_PACK_LIMITS.freshMs, now);
  const running = new Map<string, Promise<RouteReach>>();

  const quote = (mint: string, usdc: bigint) =>
    quotes.get(`${mint}:${usdc}`, async (): Promise<Quoted> => {
      try {
        const q = await quoteBuy({ outputMint: mint, usdc }, get);
        const out = BigInt((q.raw as { outAmount: string }).outAmount);
        return { ok: true, at: now(), out, impact: q.impact };
      } catch (error) {
        if (error instanceof SwapRefused && !(error instanceof SwapBusy))
          return { ok: false, at: now(), reason: error.message };
        throw new Busy();
      }
    });

  async function check(mint: string, sizes: readonly bigint[]): Promise<RouteReach> {
    const sorted = [...new Set(sizes)].filter((s) => s > 0n).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (sorted.length === 0) return { kind: "checked", at: now(), upTo: 0n };
    let asked = 0;
    let at = Number.POSITIVE_INFINITY;
    const ask = async (i: number) => {
      asked++;
      const q = await quote(mint, sorted[i] as bigint);
      at = Math.min(at, q.at);
      return q;
    };
    const first = await ask(0);
    const smallest = first.ok
      ? { usdc: sorted[0] as bigint, out: first.out, impact: first.impact }
      : undefined;
    if (!first.ok)
      return { kind: "checked", at, upTo: 0n, refused: { usdc: sorted[0] as bigint, reason: first.reason } };
    // `lo` passed; `hi` failed, or is one past the end.
    let lo = 0;
    let hi = sorted.length;
    let refused: { usdc: bigint; reason: string } | undefined;
    while (hi - lo > 1) {
      if (asked >= MAX_ROUTE_QUOTES) {
        refused = { usdc: sorted[lo + 1] as bigint, reason: "Not checked: too many sizes to quote at once." };
        break;
      }
      const mid = (lo + hi) >> 1;
      const q = await ask(mid);
      if (q.ok) lo = mid;
      else {
        hi = mid;
        refused = { usdc: sorted[mid] as bigint, reason: q.reason };
      }
    }
    return {
      kind: "checked",
      at,
      smallest,
      upTo: sorted[lo] as bigint,
      ...(refused ? { refused } : {}),
    };
  }

  return async function reach(mint: string, sizes: readonly bigint[]): Promise<RouteReach> {
    const key = `${mint}:${sizes.join(",")}`;
    const shared = running.get(key);
    if (shared) return shared;
    const work = check(mint, sizes)
      .catch((error) => {
        if (error instanceof Busy) return { kind: "busy" } as const;
        throw error;
      })
      .finally(() => running.delete(key));
    running.set(key, work);
    return work;
  };
}
