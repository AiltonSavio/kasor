"use client";

import { useEffect, useState } from "react";
import { looseBets, showsLooseBet } from "@/lib/looseBets";
import { LIVE_READ_GAP_MS } from "@/lib/predict/livePrices";
import { listBets, type PlacedBet, type StoredBet } from "@/lib/predict/store";
import { betIsOver } from "@/lib/predict/words";
import { type BetRead, readBetState } from "@/lib/predictRun";
import { receiptTail } from "./Receipt";
import { useWallet } from "./WalletContext";

/**
 * A bet's own panel on a Card whose Loan is gone (kept, or sold): the outcome the Player chose and the question, Stake, Entry
 * price and Result, the line that says a practice bet is not paid, and the way to the bet's own screen, where it is followed to
 * its result and claimed.
 */
export function BetReceipt({ bet, read }: { bet: StoredBet; read: BetRead | undefined }) {
  const tail = receiptTail({ bet, read });
  return (
    <>
      <div className="rcpt-panel">{tail?.section}</div>
      {tail?.note ? <p className="rcpt-note">{tail.note}</p> : null}
    </>
  );
}

/**
 * The bets placed with this Card whose Loan is closed, on the Card's own screen (kept, or sold): each with where it stands and
 * the way to its own screen. A Card that was repaid or sold must still lead to the bet its Loan paid for.
 */
export function CardBets({ card }: { card: string }) {
  const { wallet } = useWallet();
  const owner = wallet?.address;
  const [bets, setBets] = useState<{ bet: PlacedBet; read?: BetRead }[]>([]);
  useEffect(() => {
    if (!owner) return setBets([]);
    let cancelled = false;
    // An open Loan's bet is on the live Card itself; this lists the others. Here the Card has no drawn Loan at all.
    const mine = looseBets(listBets(owner), []).filter((b) => b.card === card);
    setBets(mine.map((bet) => ({ bet })));
    void (async () => {
      for (const bet of mine) {
        const read = await readBetState(bet);
        if (cancelled) return;
        setBets((current) => current.map((b) => (b.bet === bet ? { bet, read } : b)));
        // one keyless read in two seconds: a bet still running was read from the venue
        if (!betIsOver(read.state)) await new Promise((resolve) => setTimeout(resolve, LIVE_READ_GAP_MS));
        if (cancelled) return;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [owner, card]);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const shown = bets.filter((b) => showsLooseBet(b.bet, b.read?.state, now));
  if (shown.length === 0) return null;
  return (
    <>
      {shown.map(({ bet, read }) => (
        <BetReceipt key={String(bet.loanNumber)} bet={bet} read={read} />
      ))}
    </>
  );
}
