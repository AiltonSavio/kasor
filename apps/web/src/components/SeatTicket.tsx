"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { drawLimit, formatDeadline, formatTimeLeft, type Limits, summarise } from "@/lib/borrow";
import type { Reveal } from "@/lib/flow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { getSplit, getSplitPrices } from "@/lib/packSplit/client";
import type { SeatTarget } from "@/lib/packSplit/types";
import { formatPrice } from "@/lib/packSplit/view";
import type { SeatChoice } from "@/lib/ticketChoice";
import { useOnChange } from "@/lib/useOnChange";
import { Button } from "./Button";
import { CardZoom } from "./CardZoom";
import { GlowSlab } from "./GlowSlab";
import { Tile } from "./Tile";

type SeatRead = {
  address: string;
  title: string;
  label: string;
  price: bigint;
  free: boolean;
  closesAt?: bigint;
};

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
  pressedAt?: bigint;
  onPressUsed?: () => void;
}) {
  const key = seatKey(seat);
  const [read, setRead] = useState<{ key: string; seat: SeatRead | null }>();
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useOnChange(key, (forKey) => {
    let live = true;
    setRead(undefined);
    readSeat(seat).then(
      (s) => live && setRead({ key: forKey, seat: s }),
      () => live && setRead({ key: forKey, seat: null }),
    );
    const timer = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  });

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
    if (split.closesAt !== undefined && split.closesAt <= BigInt(Math.floor(Date.now() / 1000))) return;
    const terms = { principal: price, minDeadline: summary.deadline.deadline, label: answer.label };
    onBorrow(
      "split" in seat
        ? { kind: "seat", ...terms, seat: { split: split.address, answer: seat.answer } }
        : {
            kind: "newSplit",
            ...terms,
            seat: { machine: seat.machine, question: seat.question, answer: seat.answer },
          },
    );
  };
  const started = useRef(false);
  const settlePress = useEffectEvent((borrowable: boolean) => {
    if (pressedAt === undefined) return;
    started.current = true;
    onPressUsed?.();
    if (borrowable && price === pressedAt) press();
  });
  useEffect(() => {
    if (started.current) return;
    if (split !== undefined && problem !== undefined) {
      settlePress(false);
      return;
    }
    if (!ready) return;
    settlePress(true);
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
