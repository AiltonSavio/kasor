"use client";

import { formatDeadline } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import type { LoanRef } from "@/lib/loanRef";
import { formatUsdc } from "@/lib/money";
import type { Position } from "@/lib/pm/position";
import { Button } from "./Button";
import { ExplorerLink } from "./ExplorerLink";
import { usePmPosition } from "./usePmPosition";

export function PmPosition({ position, loan }: { position: Position; loan?: LoanRef }) {
  const { read, claim, busy, error, won, claimWinnings, canClaim } = usePmPosition(position, loan);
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
                ? "Your side won."
                : "Your side lost. Payout $0."
              : Date.now() / 1000 >= read.end
                ? "Market closed. Waiting for Kasor to post the result."
                : `Market closes ${formatDeadline(BigInt(read.end))}.`}
          </p>
          {won && read.amount > 0 && (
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
