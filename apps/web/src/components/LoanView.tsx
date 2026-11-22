"use client";

import { address } from "@solana/kit";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDeadline, formatTimeLeft } from "@/lib/borrow";
import { fetchLoanForCard, type OpenLoan } from "@/lib/loans";
import { formatUsdc } from "@/lib/money";
import { loadTrade, type SimulatedTrade } from "@/lib/trade";
import { type CardInfo, fetchCardInfo } from "@/lib/useYours";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
import { Stage } from "./Stage";

/**
 * The open Loan for one Card, read from the chain. Ticket 13 turns this into the live Card; for now it shows what was
 * drawn, what is owed and the Deadline, and the simulated trade when this browser holds one.
 */
export function LoanView({ card }: { card: string }) {
  const [loan, setLoan] = useState<OpenLoan | null>();
  const [info, setInfo] = useState<CardInfo>();
  const [trade, setTrade] = useState<SimulatedTrade>();
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cardAddress = address(card);
    Promise.all([fetchLoanForCard(cardAddress), fetchCardInfo(cardAddress)]).then(
      ([l, c]) => {
        if (cancelled) return;
        setLoan(l ?? null);
        setInfo(c);
        setTrade(loadTrade(card));
      },
      () => !cancelled && setFailed(true),
    );
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [card]);

  if (failed) {
    return (
      <main className="screen">
        <h1 className="title">Could not read the Loan</h1>
        <p className="subtitle">Try again in a moment.</p>
      </main>
    );
  }
  if (loan === undefined || !info) {
    return (
      <main className="screen">
        <h1 className="title">Loan</h1>
        <p className="subtitle" aria-live="polite">
          Reading the Loan from the chain
        </p>
      </main>
    );
  }
  if (loan === null) {
    return (
      <main className="screen">
        <h1 className="title">No open Loan</h1>
        <p className="subtitle">This Card has no Loan: it was returned or sold.</p>
        <div className="actions">
          <Link className="btn secondary" href="/">
            Home
          </Link>
        </div>
      </main>
    );
  }

  const drawn = loan.state === "drawn";
  return (
    <main className="screen">
      <Stage badge={<Badge label="Buyback Price" amount={formatUsdc(loan.floor)} />}>
        <CardImage url={info.imageUrl} name={info.name} />
      </Stage>
      <div className="below">
        <h1 className="title">{drawn ? "Loan open" : "Card deposited"}</h1>
        <p className="subtitle">{info.name}</p>
      </div>
      <dl className="facts">
        {drawn ? (
          <>
            <div>
              <dt>Drawn</dt>
              <dd>{formatUsdc(loan.principal)}</dd>
            </div>
            <div>
              <dt>Owed</dt>
              <dd>{formatUsdc(loan.principal + loan.fee)}</dd>
            </div>
            <div>
              <dt>Deadline</dt>
              <dd>
                {formatDeadline(loan.deadline)}{" "}
                <span className="chip">{formatTimeLeft(loan.deadline - now)}</span>
              </dd>
            </div>
          </>
        ) : (
          <div>
            <dt>Owed</dt>
            <dd>$0</dd>
          </div>
        )}
        {trade ? (
          <div>
            <dt>Trade (simulated)</dt>
            <dd>
              SOL {trade.side === "long" ? "Long" : "Short"} {trade.leverage}x
            </dd>
          </div>
        ) : null}
      </dl>
      <div className="actions">
        <Link className="btn secondary" href="/">
          Home
        </Link>
      </div>
    </main>
  );
}
