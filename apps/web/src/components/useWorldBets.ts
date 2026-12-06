"use client";

import { useEffect, useState } from "react";
import { NETWORK } from "@/lib/config";
import type { Market } from "@/lib/pm/market";
import {
  type HeldWorldBet,
  heldWorldBets,
  loadWorldBets,
  playMoneyLeft,
  type Results,
} from "@/lib/pm/worldBets";

const EVERY_MS = 60_000;

export type WorldBets = {
  held: HeldWorldBet[];
  /** What the wallet has left to bet with on the World preview. */
  playMoney: bigint;
  /** The preview's open markets, for what each bet is worth now. */
  open: Market[];
};

/**
 * A wallet's simulated bets on the World preview, with each market's result once it is decided. `version` is raised
 * when a bet is placed. Nothing is read where the preview does not run.
 */
export function useWorldBets(owner: string | undefined, version = 0): WorldBets {
  const [read, setRead] = useState<{ results: Results; open: Market[] }>({ results: {}, open: [] });
  const on = owner !== undefined && NETWORK === "devnet";
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new bet (`version`) is read at once
  useEffect(() => {
    if (!on || !owner) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const now = Math.floor(Date.now() / 1000);
      const ended = loadWorldBets(owner as string)
        .filter((b) => Number(b.bet.closeTime) <= now)
        .map((b) => b.bet.marketId);
      try {
        const query = ended.length > 0 ? `?ids=${encodeURIComponent([...new Set(ended)].join(","))}` : "";
        const res = await fetch(`/api/pm/world${query}`, { cache: "no-store" });
        if (res.ok) {
          const body: { markets: Market[]; results: Results } = await res.json();
          if (active)
            setRead((was) => ({ results: { ...was.results, ...body.results }, open: body.markets }));
        }
      } catch {}
      if (active) timer = setTimeout(load, EVERY_MS);
    }
    void load();
    window.addEventListener("focus", load);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", load);
    };
  }, [on, owner, version]);
  if (!on || !owner) return { held: [], playMoney: 0n, open: [] };
  const now = Math.floor(Date.now() / 1000);
  return {
    held: heldWorldBets(owner, read.results, now),
    playMoney: playMoneyLeft(owner, read.results),
    open: read.open,
  };
}
