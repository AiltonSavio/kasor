"use client";

import { useEffect, useState } from "react";
import { looseBets, showsLooseBet } from "@/lib/looseBets";
import { type BetRead, readBetState } from "@/lib/predict/betRead";
import { LIVE_READ_GAP_MS } from "@/lib/predict/livePrices";
import { betIsOver } from "@/lib/predict/state";
import { listBets, type PlacedBet, type StoredBet } from "@/lib/predict/store";
import { receiptTail } from "./Receipt";
import { useWallet } from "./WalletContext";

export function BetReceipt({ bet, read }: { bet: StoredBet; read: BetRead | undefined }) {
  const tail = receiptTail({ bet, read });
  return (
    <>
      <div className="rcpt-panel">{tail?.section}</div>
      {tail?.note ? <p className="rcpt-note">{tail.note}</p> : null}
    </>
  );
}

export function CardBets({ card }: { card: string }) {
  const { wallet } = useWallet();
  const owner = wallet?.address;
  const [bets, setBets] = useState<{ bet: PlacedBet; read?: BetRead }[]>([]);
  useEffect(() => {
    if (!owner) return setBets([]);
    let cancelled = false;
    const mine = looseBets(listBets(owner), []).filter((b) => b.card === card);
    setBets(mine.map((bet) => ({ bet })));
    void (async () => {
      for (const bet of mine) {
        const read = await readBetState(bet);
        if (cancelled) return;
        setBets((current) => current.map((b) => (b.bet === bet ? { bet, read } : b)));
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
