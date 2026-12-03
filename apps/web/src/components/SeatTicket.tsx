"use client";

import { useEffect, useRef, useState } from "react";
import { drawLimit, formatDeadline, formatTimeLeft, type Limits, summarise } from "@/lib/borrow";
import type { Reveal } from "@/lib/flow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { getSplit, getSplitPrices } from "@/lib/packSplit/client";
import type { SeatTarget } from "@/lib/packSplit/types";
import { formatPrice } from "@/lib/packSplit/view";
import { Button } from "./Button";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { Tile } from "./Tile";
import type { SeatChoice } from "./TradeTicket";

/** The seat as the ticket reads it: the question, the answer and its price, and whether it can still be taken. */
/** For a split that is filling, `closesAt` is when it stops taking Players, checked against the ticket's own clock. */
type SeatRead = {
  address: string;
  title: string;
  label: string;
  price: bigint;
  free: boolean;
  closesAt?: bigint;
};

/** A free answer of a split that is filling, at the split's price; or an answer of a new split, at today's price. */
async function readSeat(seat: SeatTarget): Promise<SeatRead | null> {
  if ("split" in seat) {
    const split = await getSplit(seat.split);
    const answer = split?.answers[seat.answer];
    if (!split || !answer) return null;
    const free = split.state === "Open" && answer.holder === undefined;
    return {
      address: split.address,
      title: split.title,
      label: answer.label,
      price: BigInt(answer.price),
      free,
      closesAt: BigInt(split.joinDeadline),
    };
  }
  const question = (await getSplitPrices(seat.machine)).find((q) => q.id === seat.question);
  const answer = question?.answers[seat.answer];
  if (!question || !answer) return null;
  return {
    address: seat.machine,
    title: question.title,
    label: answer.label,
    price: BigInt(answer.price),
    free: true,
  };
}

const seatKey = (seat: SeatTarget) =>
  "split" in seat ? `${seat.split}:${seat.answer}` : `${seat.machine}:${seat.question}:${seat.answer}`;

/**
 * The Borrow ticket for a Pack Split seat (ticket 77): the Loan's principal is the seat's price. A seat in a split that is
 * filling is borrowed for and taken in one approval; a new split is opened after the Loan pays out, in a second. The fee and
 * the Deadline are the same as for any Loan of that amount on this Card. Pressed on the split screen, it borrows as soon as
 * its terms are read.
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
  pressedAt,
  onPressUsed,
}: {
  reveal: Reveal;
  limits: Limits;
  seat: SeatTarget;
  busy: boolean;
  error: string | undefined;
  cannotBorrow?: string;
  onBorrow: (choice: SeatChoice) => void;
  onBack: () => void;
  /** The price the split screen showed when its Borrow & take was pressed for this seat: the ticket presses at that price. */
  pressedAt?: bigint;
  onPressUsed?: () => void;
}) {
  const key = seatKey(seat);
  const [read, setRead] = useState<{ key: string; seat: SeatRead | null }>();
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` names the seat; the object is new on every render
  useEffect(() => {
    let live = true;
    setRead(undefined);
    readSeat(seat).then(
      (s) => live && setRead({ key, seat: s }),
      () => live && setRead({ key, seat: null }),
    );
    const timer = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [key]);

  // only the seat this ticket names: a read of another seat (the address just changed) is never shown or acted on
  const split = read?.key === key ? read.seat : undefined;
  const answer = split ? { label: split.label } : undefined;
  const price = split?.price;
  const { range } = drawLimit(reveal.buyback, limits);
  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const summary =
    price === undefined
      ? undefined
      : summarise({ principal: price, buyback: reveal.buyback, leverage: 1, now, windowEnd, limits });
  const filling = split?.free === true && (split.closesAt === undefined || split.closesAt > now);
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
  const press = () => {
    if (!ready || !split || price === undefined || !summary?.deadline.ok || !answer) return;
    // the clock above ticks every 15 s: a split that stopped taking Players since is not borrowed for
    if (split.closesAt !== undefined && split.closesAt <= BigInt(Math.floor(Date.now() / 1000))) return;
    // the seat is the one on screen: this split (or this new split's question) and answer, at the price shown
    onBorrow({
      principal: price,
      minDeadline: summary.deadline.deadline,
      seat:
        "split" in seat
          ? { split: split.address, answer: seat.answer }
          : { machine: seat.machine, question: seat.question, answer: seat.answer },
      label: answer.label,
    });
  };
  const started = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: presses once, when the terms the split screen showed are read
  useEffect(() => {
    if (started.current || pressedAt === undefined) return;
    // read and not borrowable (gone, taken, too little time): the press is let go and the ticket shows why
    if (split !== undefined && problem !== undefined) {
      started.current = true;
      onPressUsed?.();
      return;
    }
    if (!ready) return;
    started.current = true;
    // used once, whatever it finds: the ticket shown again (Back after a decline) waits for the Player's own press
    onPressUsed?.();
    // a price other than the one pressed for is shown, and waits for the Player's own press
    if (price === pressedAt) press();
  }, [ready, problem, split]);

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
          {split ? (
            <p className="seat-ticket-answer">
              <span>{split.label}</span>
              <span className="seat-ticket-price">{formatPrice(split.price)}</span>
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
            onClick={press}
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
