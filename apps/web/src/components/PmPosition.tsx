"use client";

import { useEffect } from "react";
import { formatDeadline } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import type { LoanRef } from "@/lib/loanRef";
import { formatUsdc } from "@/lib/money";
import type { Position } from "@/lib/pm/position";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import { type PositionRead, usePmPosition } from "./usePmPosition";

/** What the panel reads every ten seconds: the market's title, result and close, the side's tokens in the wallet, their worth. */
export type PmRead = PositionRead;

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
  const { read, claim, busy, error, won, claimWinnings, canClaim } = usePmPosition(position, loan);
  useEffect(() => onRead?.(read), [read, onRead]);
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
            <Button variant="primary" disabled={busy || !canClaim} onClick={claimWinnings}>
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
