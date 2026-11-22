"use client";

import { useEffect, useMemo, useState } from "react";
import {
  drawRange,
  formatDeadline,
  formatTimeLeft,
  LEVERAGES,
  type Leverage,
  type Limits,
  type Side,
  summarise,
} from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import type { Reveal } from "@/lib/flow";
import { formatUsdc } from "@/lib/money";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";
import { Stage } from "./Stage";

export type SheetChoice = { principal: bigint; side: Side; leverage: Leverage };

const CENT = 10_000n;

/** The sheet behind "Borrow and trade": amount, trade, fee, Deadline and the plain words about what can be lost. */
export function Sheet({
  reveal,
  limits,
  busy,
  progress,
  error,
  onBorrow,
  onBack,
}: {
  reveal: Reveal;
  limits: Limits;
  busy: boolean;
  progress: string | undefined;
  error: string | undefined;
  onBorrow: (choice: SheetChoice) => void;
  onBack: () => void;
}) {
  const range = drawRange(reveal.buyback, limits);
  const [principal, setPrincipal] = useState<bigint>(() => {
    if (!range) return 0n;
    const half = (range.max / 2n / 1_000_000n) * 1_000_000n;
    return half < range.min ? range.min : half;
  });
  const [side, setSide] = useState<Side>("long");
  const [leverage, setLeverage] = useState<Leverage>(5);
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => clearInterval(id);
  }, []);

  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const summary = useMemo(
    () => summarise({ principal, buyback: reveal.buyback, leverage, now, windowEnd, limits }),
    [principal, reveal.buyback, leverage, now, windowEnd, limits],
  );
  const price = formatUsdc(reveal.buyback);
  const owed = formatUsdc(summary.owed);
  const canBorrow = range !== undefined && summary.deadline.ok;
  const nextLeverage = LEVERAGES[(LEVERAGES.indexOf(leverage) + 1) % LEVERAGES.length] ?? 5;

  return (
    <main className="screen">
      <Stage compact badge={<Badge label="Buyback Price" amount={price} />}>
        <CardImage url={reveal.card.imageUrl} name={reveal.card.name} />
      </Stage>
      <h1 className="title sheet-title">Borrow and trade</h1>

      {range ? (
        <>
          <div className="row-tile">
            <span className="label">Draw</span>
            <span className="value">{formatUsdc(principal)}</span>
          </div>
          <div className="tile slider-tile">
            <input
              type="range"
              aria-label="Amount to draw"
              min={Number(range.min / CENT)}
              max={Number(range.max / CENT)}
              step={1}
              value={Number(principal / CENT)}
              disabled={busy}
              onChange={(e) => setPrincipal(BigInt(e.target.value) * CENT)}
              style={{
                ["--fill" as string]: `${(Number(principal - range.min) / Math.max(Number(range.max - range.min), 1)) * 100}%`,
              }}
            />
            <p className="max">max {formatUsdc(range.max)}</p>
          </div>
        </>
      ) : (
        <p className="error">
          This Card is too small to borrow against: the smallest Draw is {formatUsdc(limits.minDraw)}.
        </p>
      )}

      <div className="row-tile trade">
        <span className="label">Trade</span>
        <span className="sol">SOL</span>
        <fieldset className="segmented" aria-label="Direction">
          {(["long", "short"] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={side === s}
              className={side === s ? "seg on" : "seg"}
              disabled={busy}
              onClick={() => setSide(s)}
            >
              {s === "long" ? "Long" : "Short"}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          className="lev"
          disabled={busy}
          aria-label={`Leverage ${leverage}x, change to ${nextLeverage}x`}
          onClick={() => setLeverage(nextLeverage)}
        >
          {leverage}x
        </button>
      </div>
      {NETWORK === "devnet" ? (
        <p className="muted simulated">Simulated on devnet: no order is placed.</p>
      ) : null}
      <div className="row-tile">
        <span className="label">Position</span>
        <span className="value">{formatUsdc(summary.position)}</span>
      </div>
      <div className="row-tile">
        <span className="label">Fee</span>
        <span className="value">{formatUsdc(summary.fee)}</span>
      </div>
      <div className="row-tile">
        <span className="label">Deadline</span>
        {summary.deadline.ok ? (
          <>
            <span className="when">{formatDeadline(summary.deadline.deadline)}</span>
            <span className="chip">{formatTimeLeft(summary.deadline.deadline - now)}</span>
          </>
        ) : (
          <span className="when">Too little time left on this buyback</span>
        )}
      </div>

      <div className="print">
        <p>
          If the trade loses, you can pay {owed} to keep the Card, or let it go and receive{" "}
          {formatUsdc(summary.receiveIfLetGo)}, which you collect here after the sale.
        </p>
        <p>Or sell now for {price} and trade with part of it.</p>
        <p>
          The {price} buyback is Collector Crypt's promise. If it is not paid, you repay {owed} to get the
          Card back.
        </p>
        <p>
          In the last hour before the buyback window ends, anyone can sell the Card at any price that repays
          the loan, so you may then receive less than {formatUsdc(summary.receiveIfLetGo)}.
        </p>
        <p className="approvals">
          {NETWORK === "devnet"
            ? "Two approvals: the Deposit, then the Draw. The trade is simulated on devnet; no order is placed."
            : "Three approvals: the Deposit, the Draw, then the trade on Jupiter."}
        </p>
      </div>

      <div className="actions">
        {progress ? (
          <p className="progress" aria-live="polite">
            {progress}
          </p>
        ) : null}
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          className="btn primary"
          disabled={busy || !canBorrow}
          onClick={() => onBorrow({ principal, side, leverage })}
        >
          Borrow {formatUsdc(principal)} and trade
        </button>
        <button type="button" className="btn secondary" disabled={busy} onClick={onBack}>
          Back
        </button>
      </div>
    </main>
  );
}
