"use client";

import { useEffect, useState } from "react";
import { drawRange, formatDeadline, formatTimeLeft, type Limits, summarise } from "@/lib/borrow";
import type { Reveal } from "@/lib/flow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { getSplit } from "@/lib/packSplit/client";
import type { SplitSummary } from "@/lib/packSplit/types";
import { formatPrice } from "@/lib/packSplit/view";
import { Button } from "./Button";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { Tile } from "./Tile";
import type { SeatChoice } from "./TradeTicket";

/**
 * The Borrow ticket for a Pack Split seat (ticket 77): the Loan's principal is the seat's price, and the borrow and the seat
 * go in one approval. The fee and the Deadline are the same as for any Loan of that amount on this Card.
 */
export function SeatTicket({
  reveal,
  limits,
  seat,
  busy,
  error,
  cannotBorrow,
  onBorrow,
  onBack,
}: {
  reveal: Reveal;
  limits: Limits;
  seat: { split: string; answer: number };
  busy: boolean;
  error: string | undefined;
  cannotBorrow?: string;
  onBorrow: (choice: SeatChoice) => void;
  onBack: () => void;
}) {
  const [read, setRead] = useState<SplitSummary | null>();
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    let live = true;
    setRead(undefined);
    getSplit(seat.split).then(
      (s) => live && setRead(s ?? null),
      () => live && setRead(null),
    );
    const timer = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [seat.split]);

  // only the split this ticket names: a read of another split (the address just changed) is never shown or acted on
  const split = read && read.address === seat.split ? read : read === null ? null : undefined;
  const answer = split?.answers[seat.answer];
  const price = answer ? BigInt(answer.price) : undefined;
  const range = drawRange(reveal.buyback, limits);
  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const summary =
    price === undefined
      ? undefined
      : summarise({ principal: price, buyback: reveal.buyback, leverage: 1, now, windowEnd, limits });
  const filling = split?.state === "Open" && BigInt(split.joinDeadline) > now && answer?.holder === undefined;
  const fits = range !== undefined && price !== undefined && price >= range.min && price <= range.max;
  const problem =
    cannotBorrow ??
    (split === null || (split && !filling)
      ? "This seat is no longer free. Go back and pick another."
      : price !== undefined && !fits
        ? `This Card can borrow ${range ? `${formatUsdc(range.min)} to ${formatUsdc(range.max)}` : "nothing"} right now, so not this seat's ${formatPrice(price)}.`
        : summary && !summary.deadline.ok
          ? "Too little time is left on this Card's buyback to borrow."
          : undefined);
  const ready =
    !busy && problem === undefined && price !== undefined && summary?.deadline.ok === true && answer;

  return (
    <div className="ticket seat-ticket">
      <div className="ticket-top">
        <button
          type="button"
          className="back-arrow"
          onClick={onBack}
          disabled={busy}
          aria-label="Back to the Card"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </button>
        <h1 className="ticket-title">Borrow for a seat</h1>
      </div>
      <div className="ticket-card-strip">
        <div className="ticket-thumb">
          <CardZoom card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name}>
            <GlowSlab card={reveal.card.address} url={reveal.card.imageUrl} name={reveal.card.name} />
          </CardZoom>
        </div>
        <div className="ticket-card-text">
          <span className="ticket-card-name">{reveal.card.name}</span>
          {range ? <span className="muted">Borrow up to {formatUsdc(range.max)}</span> : null}
        </div>
      </div>
      {split === undefined ? (
        <p className="muted" aria-busy="true">
          Reading the split…
        </p>
      ) : (
        <>
          {split ? <h2 className="seat-ticket-question">{split.title}</h2> : null}
          {answer ? (
            <p className="seat-ticket-answer">
              <span>{answer.label}</span>
              <span className="seat-ticket-price">{formatPrice(BigInt(answer.price))}</span>
            </p>
          ) : null}
          <div className="stat-row">
            <Tile label="Borrow" value={price !== undefined ? formatPrice(price) : "—"} />
            <Tile label="Fee" value={summary ? formatOwed(summary.fee) : "—"} />
            <Tile
              label="Repay by"
              wide
              value={summary?.deadline.ok ? formatDeadline(summary.deadline.deadline) : "—"}
              chip={summary?.deadline.ok ? formatTimeLeft(summary.deadline.deadline - now) : undefined}
            />
          </div>
          {problem ? <p className="muted">{problem}</p> : null}
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <Button
            variant="primary"
            className="seat-ticket-take"
            disabled={!ready}
            pending={busy}
            onClick={() => {
              if (!ready || !split || price === undefined || !summary?.deadline.ok || !answer) return;
              // the seat is the split on screen: its address, this answer, this answer's price
              onBorrow({
                principal: price,
                minDeadline: summary.deadline.deadline,
                seat: { split: split.address, answer: seat.answer },
                label: answer.label,
              });
            }}
          >
            {answer && price !== undefined
              ? `Borrow and take ${answer.label} · ${formatPrice(price)}`
              : "Borrow"}
          </Button>
        </>
      )}
    </div>
  );
}
