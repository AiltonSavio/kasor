// How far the swap routes from USDC into a token reach: the largest of the given sale sizes Jupiter quotes within the
// impact limit. Search for an upper bound, then check intervening sizes before offering a Pack.

import { type JupiterGet, jupiterGet, quoteBuy, SwapBusy, SwapRefused } from "@/lib/tokenSwap";
import { definiteCache } from "../definiteCache";
import { type RouteReach, TOKEN_PACK_LIMITS, USDC_MINT } from "./eligibility";

/** The most quotes one check asks across all Packs. */
export const MAX_ROUTE_QUOTES = 12;

type Quoted =
  | { ok: true; at: number; out: bigint; impact: number }
  | { ok: false; at: number; reason: string };

class Busy extends Error {}
class BudgetReached extends Error {}

// A malformed success is retryable. Only a definite refusal belongs in the shared route cache.
function checkedResponse(get: JupiterGet, mint: string, usdc: bigint): JupiterGet {
  return async (url) => {
    const answer = await get(url);
    if (answer.status !== 200) return answer;
    const q = answer.body as Record<string, unknown> | null;
    if (
      q?.inputMint !== USDC_MINT ||
      q.outputMint !== mint ||
      q.swapMode !== "ExactIn" ||
      q.inAmount !== String(usdc) ||
      !Array.isArray(q.routePlan) ||
      !q.routePlan.length ||
      typeof q.otherAmountThreshold !== "string" ||
      !/^[1-9]\d*$/.test(q.otherAmountThreshold) ||
      typeof q.outAmount !== "string" ||
      !/^[1-9]\d*$/.test(q.outAmount) ||
      BigInt(q.otherAmountThreshold) > BigInt(q.outAmount) ||
      typeof q.priceImpactPct !== "string" ||
      !q.priceImpactPct.trim() ||
      !Number.isFinite(Number(q.priceImpactPct)) ||
      Number(q.priceImpactPct) < 0
    )
      throw new Busy();
    return answer;
  };
}

export function createRouteReader(deps: { get?: JupiterGet; now?: () => number } = {}) {
  const get = deps.get ?? jupiterGet;
  const now = deps.now ?? Date.now;
  const quotes = definiteCache<Quoted>(TOKEN_PACK_LIMITS.freshMs, now);
  const running = new Map<string, Promise<RouteReach>>();

  const quote = (mint: string, usdc: bigint, count: () => void) =>
    quotes.get(`${mint}:${usdc}`, async (): Promise<Quoted> => {
      count();
      const at = now();
      try {
        const q = await quoteBuy({ outputMint: mint, usdc }, checkedResponse(get, mint, usdc));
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
    const count = () => {
      if (asked >= MAX_ROUTE_QUOTES) throw new BudgetReached();
      asked++;
    };
    const tested = new Map<number, Quoted>();
    const ask = async (i: number) => {
      const usdc = sorted[i] as bigint;
      const hit = tested.get(i);
      if (hit) return hit;
      const q = await quote(mint, usdc, count);
      tested.set(i, q);
      if (q.ok) samples.push({ usdc, out: q.out, impact: q.impact });
      at = Math.min(at, q.at);
      return q;
    };

    let hi = sorted.length;
    let lo = -1;
    let refused: { usdc: bigint; reason: string } | undefined;
    let incomplete = false;
    const probe = async (i: number) => {
      const q = await ask(i);
      if (q.ok) lo = i;
      else {
        hi = i;
        refused = { usdc: sorted[i] as bigint, reason: q.reason };
      }
    };
    try {
      await probe(0);
      if (sorted.length > MAX_ROUTE_QUOTES) {
        // A large list can often be ruled out early. Probe its prices and narrow the remaining range.
        const required = new Set(prices);
        for (let i = 1; i < hi; i++) if (required.has(sorted[i] as bigint)) await probe(i);
        while (hi - lo > 1) await probe((lo + hi) >> 1);
      }
      // A boundary alone cannot prove every intervening sale can be quoted. With Pack prices supplied,
      // check each size up to the first refusal. A later check reuses the results without spending its budget.
      if (prices.length || sorted.length <= MAX_ROUTE_QUOTES) {
        lo = -1;
        for (let i = 0; i < hi; i++) await probe(i);
      }
    } catch (error) {
      if (!(error instanceof BudgetReached)) throw error;
      incomplete = true;
      lo = -1;
      while (tested.get(lo + 1)?.ok) lo++;
    }
    return {
      kind: "checked",
      at,
      quotes: samples,
      upTo: sorted[lo] ?? 0n,
      ...(incomplete ? { incomplete } : {}),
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
