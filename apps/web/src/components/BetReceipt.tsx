"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { looseBets, showsLooseBet } from "@/lib/looseBets";
import { formatUsdc } from "@/lib/money";
import { LIVE_READ_GAP_MS } from "@/lib/predict/livePrices";
import { betOutcome } from "@/lib/predict/outcome";
import { betSummary, listBets, type PlacedBet, type StoredBet } from "@/lib/predict/store";
import { betIsOver, receiptBetLine } from "@/lib/predict/words";
import { type BetRead, readBetState } from "@/lib/predictRun";
import { betPath } from "@/lib/routes";
import { SIMULATED_TAG } from "@/lib/simulated";
import { isSimulated } from "./BetPanel";
import { useWallet } from "./WalletContext";

/**
 * A bet's own block on a receipt (after a repayment or a sale, on a closed Loan, and on the Card's screen once its Loan is
 * gone): the outcome the Player chose and the question, where the bet stands, a tag when it is simulated so its result is
 * never read as part of the money that moved, and the way to the bet's own screen, where it is followed to its result and
 * claimed.
 */
export function BetReceipt({ bet, read }: { bet: StoredBet; read: BetRead | undefined }) {
  if (bet.kind === "failed") {
    return (
      <div className="receipt-block">
        <p className="receipt-block-head">Your bet</p>
        <p className="receipt-text">{bet.message}</p>
      </div>
    );
  }
  return (
    <div className="receipt-block">
      <p className="receipt-block-head">
        Your bet {isSimulated(bet) ? <span className="sim-tag">{SIMULATED_TAG}</span> : null}
      </p>
      <p className="receipt-text">
        <strong>{betOutcome(bet).label}</strong> · {betSummary(bet).title}
      </p>
      <p className="receipt-text">
        {read ? receiptBetLine(read.state, formatUsdc, isSimulated(bet)) : "Reading where your bet stands."}
      </p>
      <Link className="receipt-link" href={betPath(bet)}>
        Follow your bet
      </Link>
    </div>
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
