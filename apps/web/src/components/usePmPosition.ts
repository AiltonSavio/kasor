"use client";

import { useCallback, useEffect, useState } from "react";
import type { LoanRef } from "@/lib/loanRef";
import { sideWon } from "@/lib/pm/market";
import { type Position, remember, remembered } from "@/lib/pm/position";
import { type PositionRead, readPmPosition } from "@/lib/pm/positionRead";
import { useWallet } from "./WalletContext";

export type { PositionRead };

/** A read someone else keeps current (the open Loan model); the hook then reads nothing itself. */
export type GivenRead = { read: PositionRead | undefined; claimed: () => void };

export function usePmPosition(position: Position, loan?: LoanRef, given?: GivenRead) {
  const { wallet } = useWallet();
  const [ownRead, setRead] = useState<PositionRead>();
  const [emptied, setEmptied] = useState<{ of: PositionRead | undefined; read: PositionRead }>();
  const read = given ? (emptied && emptied.of === given.read ? emptied.read : given.read) : ownRead;
  const [claim, setClaim] = useState(() => (loan && remembered(loan)?.claim) || position.claim);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const follows = given === undefined;
  const { market, owner, side } = position;
  const fetchPosition = useCallback(() => readPmPosition({ market, owner, side }), [market, owner, side]);
  useEffect(() => {
    if (!follows) return;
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
  }, [fetchPosition, follows]);
  const won = read !== undefined && sideWon(position.side, read.winner);
  async function claimWinnings() {
    if (!wallet || !read || busy || !won || read.amount <= 0) return;
    setBusy(true);
    setError("");
    try {
      const { submitOrder } = await import("@/lib/pm/orders");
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
      const zero = { ...read, amount: 0, worth: 0 };
      if (given) {
        setEmptied({ of: given.read, read: zero });
        given.claimed();
      } else setRead(zero);
    } catch {
      setError("Could not confirm the claim. Check your wallet balance and try again.");
    } finally {
      setBusy(false);
    }
  }
  return { read, claim, busy, error, won, claimWinnings, canClaim: wallet?.address === position.owner };
}
