"use client";

import Link from "next/link";
import { type PointerEvent, useRef, useState } from "react";
import { WINDOW_SECS } from "@/lib/config";
import { formatCountdown } from "@/lib/live";
import { formatOwed, formatUsdc } from "@/lib/money";
import { positionWord } from "@/lib/position";
import { preloadCard } from "@/lib/preload";
import { cardPath } from "@/lib/routes";
import { Button } from "./Button";
import { Countdown } from "./Countdown";
import { Dialog } from "./Dialog";
import { GlowSlab } from "./GlowSlab";
import { MarketLogo } from "./MarketLogo";
import { Pill } from "./Pill";
import { usePreload } from "./usePreload";
import { useViewer } from "./useViewer";
import { BetResult, type CardRow, PnlText } from "./YoursList";

function FanFacts({ row, now }: { row: CardRow; now: bigint }) {
  const end =
    row.kind === "owned" && row.windowEndsAt ? Math.floor(row.windowEndsAt.getTime() / 1000) : undefined;
  return (
    <>
      <div className="fan-line">
        {row.kind === "perp" ? (
          <>
            <MarketLogo market={row.market} size={27} />
            {row.market}
            <Pill tone={row.side === "long" ? "profit" : "loss"}>{positionWord(row.side, row.leverage)}</Pill>
            <PnlText pnl={row.pnl} />
          </>
        ) : row.kind === "bet" ? (
          <>
            <span className="fan-question">{row.question}</span>
            <Pill tone={row.outcome.tone}>{row.outcome.label}</Pill>
            <BetResult pnl={row.pnl} reading={row.reading} />
          </>
        ) : (
          <>
            <span>{row.owed !== undefined ? "On loan" : (row.status ?? "Available to borrow")}</span>
            <strong>{formatUsdc(row.value)}</strong>
          </>
        )}
      </div>
      {row.owed !== undefined ? (
        <div className="fan-debt">
          <span>
            You owe <strong>{formatOwed(row.owed)}</strong>
          </span>
          {row.deadline !== undefined && (
            <span className="fan-deadline">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              {row.deadline > now && <span className="visually-hidden">Time left </span>}
              {formatCountdown(row.deadline - now)}
            </span>
          )}
        </div>
      ) : end !== undefined ? (
        <Countdown kind="window" endsAt={end} startsAt={end - WINDOW_SECS} size="row" />
      ) : null}
    </>
  );
}

function useFanDrag(move: (step: number) => void) {
  const drag = useRef<{ id: number; x: number; y: number; horizontal: boolean } | null>(null);
  function finish(e: PointerEvent<HTMLElement>) {
    const start = drag.current;
    if (!start || e.pointerId !== start.id) return;
    drag.current = null;
    const stage = e.currentTarget;
    stage.removeAttribute("data-dragging");
    stage.style.removeProperty("--slide");
    const dx = e.clientX - start.x;
    if (start.horizontal && e.type === "pointerup" && Math.abs(dx) >= 28) move(dx < 0 ? 1 : -1);
  }
  return {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (!e.isPrimary || e.button !== 0 || !(e.target as Element).closest(".fan-stage,.fan-step")) return;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, horizontal: false };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const start = drag.current;
      if (!start || start.id !== e.pointerId) return;
      const dx = e.clientX - start.x;
      if (!start.horizontal) {
        const dy = Math.abs(e.clientY - start.y);
        if (Math.max(Math.abs(dx), dy) < 6) return;
        if (dy >= Math.abs(dx)) {
          drag.current = null;
          return;
        }
        start.horizontal = true;
        // A swipe ends on the section so the browser cannot activate the inspection link underneath.
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.setAttribute("data-dragging", "");
      }
      e.currentTarget.style.setProperty("--slide", Math.max(-1, Math.min(1, dx / 115)).toString());
    },
    onPointerUp: finish,
    onPointerCancel: finish,
    onLostPointerCapture(e: PointerEvent<HTMLElement>) {
      if (e.target === e.currentTarget) finish(e);
    },
  };
}

type Props = {
  cards: CardRow[];
  index: number;
  now: bigint;
  choose: (card: string) => void;
  move: (step: number) => void;
};
export function CardFan({ cards, index, now, choose, move }: Props) {
  const viewer = useViewer();
  const active = cards[index];
  const preload = usePreload(
    (client, screens, { fingerDown }) =>
      active && preloadCard(client, screens, active.card, viewer, { fingerDown }),
  );
  const drag = useFanDrag(move);
  if (!active) return null;
  const count = cards.length;
  const dots = Math.min(count, 5);
  const visible = [-2, -1, 0, 1, 2].filter(
    (offset) => offset >= -Math.floor((count - 1) / 2) && offset <= Math.floor(count / 2),
  );
  return (
    <section
      className="collection-fan"
      aria-label="Loans and Cards available to borrow against"
      aria-roledescription="carousel"
      {...(count > 1 ? drag : {})}
    >
      <Link
        href={cardPath(active.card)}
        prefetch={false}
        draggable={false}
        className="yours-row"
        {...preload}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
            e.preventDefault();
            move(e.key === "ArrowRight" ? 1 : -1);
          }
        }}
      >
        <div className="fan-stage">
          {visible.map((offset) => {
            const row = cards[(index + offset + count) % count];
            return row ? (
              <div className="fan-slab" key={row.card} data-offset={offset} aria-hidden={offset !== 0}>
                <GlowSlab card={row.card} name={row.name} url={row.imageUrl} hero={offset === 0} />
              </div>
            ) : null;
          })}
        </div>
        <span className="yours-name" title={active.name} aria-live="polite">
          {active.name}
        </span>
        <FanFacts row={active} now={now} />
      </Link>
      {count > 1 && (
        <>
          <Button
            className="fan-step fan-prev"
            variant="quiet"
            aria-label="Previous Card"
            onClick={() => move(-1)}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
              <polyline
                points="15 6 9 12 15 18"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Button>
          <Button
            className="fan-step fan-next"
            variant="quiet"
            aria-label="Next Card"
            onClick={() => move(1)}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none">
              <polyline
                points="9 6 15 12 9 18"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Button>
          <div className="fan-dots">
            {Array.from({ length: dots }, (_, i) => i).map((position) => (
              <span
                key={position}
                data-current={position === Math.round((index * (dots - 1)) / (count - 1))}
              />
            ))}
            <input
              type="range"
              aria-label="Card position"
              min={1}
              max={count}
              value={index + 1}
              aria-valuetext={active.name}
              onChange={(e) => {
                const card = cards[e.target.valueAsNumber - 1];
                if (card) choose(card.card);
              }}
            />
          </div>
          <FanPicker cards={cards} current={active.card} choose={choose} />
        </>
      )}
    </section>
  );
}

export function FanPicker({
  cards,
  current,
  choose,
  deadlines = false,
}: Pick<Props, "cards" | "choose"> & { current?: string; deadlines?: boolean }) {
  const [picking, setPicking] = useState(false);
  return (
    <>
      <Button
        variant="quiet"
        className={deadlines ? undefined : "fan-nav"}
        size={deadlines ? "compact" : "default"}
        aria-label={deadlines ? undefined : "Choose a Card"}
        aria-haspopup="dialog"
        aria-expanded={picking}
        onClick={() => setPicking(true)}
      >
        {deadlines ? (
          `${cards.length} ${cards.length === 1 ? "deadline" : "deadlines"} passed →`
        ) : (
          <svg
            aria-hidden="true"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            {[2, 14].flatMap((x) =>
              [2, 14].map((y) => <rect key={x * 100 + y} x={x} y={y} width="8" height="8" rx="1.6" />),
            )}
          </svg>
        )}
      </Button>
      <Dialog
        title={deadlines ? "Deadlines passed" : "Choose a Card"}
        open={picking}
        onClose={() => setPicking(false)}
      >
        {picking && (
          <div className="fan-choices">
            {cards.map((row) => (
              <Button
                variant="quiet"
                className="fan-choice"
                key={row.card}
                aria-current={row.card === current}
                onClick={() => {
                  choose(row.card);
                  setPicking(false);
                }}
              >
                <span aria-hidden="true">
                  <GlowSlab card={row.card} name={row.name} url={row.imageUrl} />
                </span>
                <span>
                  {row.name}
                  <small>
                    {row.kind === "perp"
                      ? `${row.market} · ${positionWord(row.side, row.leverage)}`
                      : row.kind === "bet"
                        ? `${row.outcome.label} · ${row.question}`
                        : row.owed !== undefined
                          ? "On loan"
                          : "Available to borrow"}
                  </small>
                  {deadlines && row.owed !== undefined && <small>You owe {formatOwed(row.owed)}</small>}
                </span>
                {row.card === current && (
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="m5 12 4 4 10-10"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </Button>
            ))}
          </div>
        )}
      </Dialog>
    </>
  );
}
