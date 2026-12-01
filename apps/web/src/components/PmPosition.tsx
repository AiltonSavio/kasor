"use client";

import { PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import type { LoanRef } from "@/lib/loanRef";
import { formatUsdc } from "@/lib/money";
import { balance, readMarket } from "@/lib/pm/client";
import { sideWon } from "@/lib/pm/market";
import { type Position, remember, remembered, submitOrder } from "@/lib/pm/position";
import { marketClient } from "@/lib/pm/settings";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import { useWallet } from "./WalletContext";

/** What the panel reads every ten seconds: the market's title, result and close, and the side's tokens in the wallet. */
export type PmRead = { title: string; amount: number; winner: number; end: number };

export function PmPosition({
  position,
  loan,
  onRead,
  payoutHere = true,
}: {
  position: Position;
  loan?: LoanRef;
  /** Told each read, so an open Loan's screen can offer the result's one tap. */
  onRead?: (read: PmRead | undefined) => void;
  /** False while the Loan is open: its winnings are taken with the Repay, so a payout here would leave the debt open. */
  payoutHere?: boolean;
}) {
  const { wallet } = useWallet();
  const [read, setRead] = useState<PmRead>();
  useEffect(() => onRead?.(read), [read, onRead]);
  const [claim, setClaim] = useState(() => (loan && remembered(loan)?.claim) || position.claim);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fetchPosition = useCallback(async () => {
    const c = await marketClient();
    const m = await c.fetchMarket(new PublicKey(position.market));
    if (!m) throw new Error("Market unavailable.");
    const amount = await balance(
      c,
      position.side === "yes" ? m.yesMint : m.noMint,
      new PublicKey(position.owner),
    );
    return {
      title: readMarket(new PublicKey(position.market), m).title,
      amount,
      winner: m.winningSide,
      end: m.endTs.toNumber(),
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
      setRead({ ...read, amount: 0 });
    } catch {
      setError("Could not confirm the claim. Check your wallet balance and try again.");
    } finally {
      setBusy(false);
    }
  }
  const side = position.side.toUpperCase();
  return (
    <section className="predict-detail" aria-label="Prediction position">
      <h2>{read?.title ?? position.title}</h2>
      {loan && !position.signature && (
        <p>Swap confirmation unavailable. The balance below is for this wallet and market.</p>
      )}
      <p>
        {side} position <ExplorerLink signature={position.signature} network={NETWORK} what="market swap" />
      </p>
      {read ? (
        <>
          <p>
            Wallet balance · {(read.amount / 1e6).toLocaleString(undefined, { maximumFractionDigits: 6 })}{" "}
            {side} tokens
          </p>
          <p>
            {read.winner
              ? won
                ? read.amount > 0
                  ? "Your side won."
                  : `Your side won. No winning tokens of this market are left in this wallet to take.${payoutHere ? "" : " This Card's Loan still needs repaying."}`
                : "Your side lost. Payout $0."
              : Date.now() / 1000 >= read.end
                ? "Market closed. Waiting for Kasor to post the result."
                : `Market closes ${formatDeadline(BigInt(read.end))}.`}
          </p>
          {payoutHere && won && read.amount > 0 && (
            <Button
              variant="primary"
              disabled={busy || wallet?.address !== position.owner}
              onClick={claimWinnings}
            >
              {busy ? "Claiming…" : `Claim ${formatUsdc(BigInt(read.amount))} for this market`}
            </Button>
          )}
        </>
      ) : (
        <p role="status">Reading the market and wallet balance…</p>
      )}
      {claim && (
        <p>
          Claim confirmed <ExplorerLink signature={claim} network={NETWORK} what="winning payout" />
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
