"use client";

import { PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useState } from "react";
import type { LoanRef } from "@/lib/loanRef";
import { balance, readMarket } from "@/lib/pm/client";
import { sideWon, yesPrice } from "@/lib/pm/market";
import { type Position, remember, remembered, submitOrder } from "@/lib/pm/position";
import { marketClient } from "@/lib/pm/settings";
import { useWallet } from "./WalletContext";

export type PositionRead = {
  title: string;
  /** The wallet's tokens of the side, in micro-shares. */
  amount: number;
  winner: number;
  end: number;
  /** What the tokens are worth now, in USDC base units: the whole amount on a win, nothing on a loss, else at the side's price. */
  worth: number;
};

/** One wallet position read from the chain every ten seconds, and its claim. */
export function usePmPosition(position: Position, loan?: LoanRef) {
  const { wallet } = useWallet();
  const [read, setRead] = useState<PositionRead>();
  const [claim, setClaim] = useState(() => (loan && remembered(loan)?.claim) || position.claim);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fetchPosition = useCallback(async (): Promise<PositionRead> => {
    const c = await marketClient();
    const key = new PublicKey(position.market);
    const m = await c.fetchMarket(key);
    if (!m) throw new Error("Market unavailable.");
    const amount = await balance(
      c,
      position.side === "yes" ? m.yesMint : m.noMint,
      new PublicKey(position.owner),
    );
    const market = readMarket(key, m);
    const winning = position.side === "yes" ? 1 : 2;
    const yes = yesPrice(market, Math.floor(Date.now() / 1000));
    const price = position.side === "yes" ? yes : 1 - yes;
    return {
      title: market.title,
      amount,
      winner: m.winningSide,
      end: m.endTs.toNumber(),
      worth: market.winner ? (market.winner === winning ? amount : 0) : Math.floor(amount * price),
    };
  }, [position.market, position.owner, position.side]);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await fetchPosition();
        if (active) setRead(next);
      } catch {
        if (active) setRead(undefined);
      } finally {
        if (active) timer = setTimeout(tick, 10000);
      }
    };
    void tick();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [fetchPosition]);
  const won = read !== undefined && sideWon(position.side, read.winner);
  async function claimWinnings() {
    if (!wallet || !read || busy || !won || read.amount <= 0) return;
    setBusy(true);
    setError("");
    try {
      const sig = await submitOrder(wallet, {
        kind: "claim",
        owner: position.owner,
        market: position.market,
        side: position.side,
        amount: read.amount,
        minimum: 0,
      });
      setClaim(sig);
      if (loan) remember(loan, { ...position, claim: sig });
      setRead({ ...read, amount: 0, worth: 0 });
    } catch {
      setError("Could not confirm the claim. Check your wallet balance and try again.");
    } finally {
      setBusy(false);
    }
  }
  return { read, claim, busy, error, won, claimWinnings, canClaim: wallet?.address === position.owner };
}
