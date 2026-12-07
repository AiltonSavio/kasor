"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { marketChanged } from "@/lib/data/markets";
import { pmPositionRead } from "@/lib/data/positions";
import type { LoanRef } from "@/lib/loanRef";
import { sideWon } from "@/lib/pm/market";
import { type Position, remember, remembered } from "@/lib/pm/position";
import type { PositionRead } from "@/lib/pm/positionRead";
import { useWallet } from "./WalletContext";

export type { PositionRead };

/** A read someone else keeps current (the open Loan model); the hook then reads nothing itself. */
export type GivenRead = { read: PositionRead | undefined; claimed: () => void };

export function usePmPosition(position: Position, loan?: LoanRef, given?: GivenRead) {
  const { wallet } = useWallet();
  const client = useQueryClient();
  const follows = given === undefined;
  const followed = useQuery({ ...pmPositionRead(position), enabled: follows }).data;
  // Claimed from this screen: drawn emptied, so a node that has not caught up cannot offer the claim again.
  const [claimedHere, setClaimedHere] = useState(false);
  const ownRead = followed && claimedHere ? { ...followed, amount: 0, worth: 0 } : followed;
  const [emptied, setEmptied] = useState<{ of: PositionRead | undefined; read: PositionRead }>();
  const read = given ? (emptied && emptied.of === given.read ? emptied.read : given.read) : ownRead;
  const [claim, setClaim] = useState(() => (loan && remembered(loan)?.claim) || position.claim);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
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
      } else setClaimedHere(true);
      // The confirmed claim refreshes the wallet's reads (positions, balance); the market is read again here.
      void marketChanged(client, position.market);
    } catch {
      setError("Could not confirm the claim. Check your wallet balance and try again.");
    } finally {
      setBusy(false);
    }
  }
  return { read, claim, busy, error, won, claimWinnings, canClaim: wallet?.address === position.owner };
}
