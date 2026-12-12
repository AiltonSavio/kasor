// How far the swap routes from USDC into a token reach: the largest of the given sale sizes Jupiter quotes within the
// impact limit, checking Pack prices before binary-searching the remaining sale sizes. Assumes a larger buy never moves the price less.

import { type JupiterGet, jupiterGet, quoteBuy, SwapBusy, SwapRefused } from "@/lib/tokenSwap";
import { definiteCache } from "../definiteCache";
import { type RouteReach, TOKEN_PACK_LIMITS } from "./eligibility";

/** The most quotes one check asks across all Packs. */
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
      const at = now();
      try {
        const q = await quoteBuy({ outputMint: mint, usdc }, get);
        const out = BigInt((q.raw as { outAmount: string }).outAmount);
        return { ok: true, at, out, impact: q.impact };
      } catch (error) {
        if (error instanceof SwapRefused && !(error instanceof SwapBusy))
          return { ok: false, at, reason: error.message };
        throw new Busy();
      }
    });

  async function check(
    mint: string,
    sizes: readonly bigint[],
    prices: readonly bigint[],
  ): Promise<RouteReach> {
    const sorted = [...new Set(sizes)].filter((s) => s > 0n).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const samples: Extract<RouteReach, { kind: "checked" }>["quotes"] = [];
    if (sorted.length === 0) return { kind: "checked", at: now(), upTo: 0n, quotes: samples };
    let asked = 0;
    let at = Number.POSITIVE_INFINITY;
    const ask = async (i: number) => {
      asked++;
      const usdc = sorted[i] as bigint;
      const q = await quote(mint, usdc);
      if (q.ok) samples.push({ usdc, out: q.out, impact: q.impact });
      at = Math.min(at, q.at);
      return q;
    };
    const first = await ask(0);
    if (!first.ok)
      return {
        kind: "checked",
        at,
        upTo: 0n,
        quotes: samples,
        refused: { usdc: sorted[0] as bigint, reason: first.reason },
      };
    // `lo` passed; `hi` failed, or is one past the end.
    let lo = 0;
    let hi = sorted.length;
    let refused: { usdc: bigint; reason: string } | undefined;
    // An actionable Pack price must itself pass. Only interpolate between tested sizes for possible sales.
    const required = new Set(prices);
    const priceIndexes = sorted.flatMap((size, i) => (i && required.has(size) ? [i] : []));
    while (hi - lo > 1) {
      if (asked >= MAX_ROUTE_QUOTES) {
        refused = { usdc: sorted[lo + 1] as bigint, reason: "Not checked: too many sizes to quote at once." };
        break;
      }
      const price = priceIndexes.shift();
      const mid = price !== undefined && price < hi ? price : (lo + hi) >> 1;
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
      quotes: samples,
      upTo: sorted[lo] as bigint,
      ...(refused ? { refused } : {}),
    };
  }

  return async function reach(
    mint: string,
    sizes: readonly bigint[],
    prices: readonly bigint[] = [],
  ): Promise<RouteReach> {
    const key = `${mint}:${sizes.join(",")}:${prices.join(",")}`;
    const shared = running.get(key);
    if (shared) return shared;
    const work = check(mint, sizes, prices)
      .catch((error) => {
        if (error instanceof Busy) return { kind: "busy" } as const;
        throw error;
      })
      .finally(() => running.delete(key));
    running.set(key, work);
    return work;
  };
}
