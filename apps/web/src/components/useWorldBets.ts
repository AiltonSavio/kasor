"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { NETWORK } from "@/lib/config";
import { worldMarketsRead, worldResultsRead } from "@/lib/data/markets";
import type { Market } from "@/lib/pm/market";
import { type HeldWorldBet, heldWorldBets, loadWorldBets, playMoneyLeft } from "@/lib/pm/worldBets";

export type WorldBets = {
  held: HeldWorldBet[];
  /** What the wallet has left to bet with on the World preview. */
  playMoney: bigint;
  /** The preview's open markets, for what each bet is worth now. */
  open: Market[];
};

/**
 * A wallet's simulated bets on the World preview (kept in this browser), with each market's result once it is decided.
 * Nothing is read where the preview does not run.
 */
export function useWorldBets(owner: string | undefined): WorldBets {
  const on = owner !== undefined && NETWORK === "devnet";
  const now = Math.floor(Date.now() / 1000);
  const ended = on
    ? [
        ...new Set(
          loadWorldBets(owner)
            .filter((b) => Number(b.bet.closeTime) <= now)
            .map((b) => b.bet.marketId),
        ),
      ].sort()
    : [];
  const open = useQuery({ ...worldMarketsRead(), enabled: on }).data ?? [];
  // A new bet ending asks for a new set of results: the ones already known stay shown meanwhile.
  const results = useQuery({ ...worldResultsRead(ended), placeholderData: keepPreviousData }).data ?? {};
  if (!on || !owner) return { held: [], playMoney: 0n, open: [] };
  return { held: heldWorldBets(owner, results, now), playMoney: playMoneyLeft(owner, results), open };
}
