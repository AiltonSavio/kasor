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
import { DEFAULT_MARKET, MARKET_KEYS, type MarketKey } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { termsAvailable } from "@/lib/termsText";
import { fetchMarketPrice, tradeQuote } from "@/lib/trade";
import { Badge } from "./Badge";
import { CardImage } from "./CardImage";

export type SheetChoice = { principal: bigint; market: MarketKey; side: Side; leverage: Leverage };

/** Leverage is preselected at 3x when the sheet opens; 10x stays the top. */
const DEFAULT_LEVERAGE: Leverage = 3;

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
  const [market, setMarket] = useState<MarketKey>(DEFAULT_MARKET);
  const [side, setSide] = useState<Side>("long");
  const [leverage, setLeverage] = useState<Leverage>(DEFAULT_LEVERAGE);
  const [now, setNow] = useState(() => BigInt(Math.floor(Date.now() / 1000)));
  useEffect(() => {
    const id = setInterval(() => setNow(BigInt(Math.floor(Date.now() / 1000))), 15_000);
    return () => clearInterval(id);
  }, []);

  // The chosen market's live price, read again every ten seconds while the sheet is open.
  const [marketPrice, setMarketPrice] = useState<bigint>();
  useEffect(() => {
    setMarketPrice(undefined);
    let cancelled = false;
    const read = () =>
      fetchMarketPrice(market).then(
        (p) => !cancelled && setMarketPrice(p),
        () => undefined,
      );
    void read();
    const id = setInterval(read, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [market]);
  const quote = tradeQuote({ side, leverage, principal, price: marketPrice });

  const windowEnd = reveal.buybackEndsAt ? BigInt(Math.floor(reveal.buybackEndsAt.getTime() / 1000)) : 0n;
  const summary = useMemo(
    () => summarise({ principal, buyback: reveal.buyback, leverage, now, windowEnd, limits }),
    [principal, reveal.buyback, leverage, now, windowEnd, limits],
  );
  const price = formatUsdc(reveal.buyback);
  const owed = formatUsdc(summary.owed);
  const canBorrow = range !== undefined && summary.deadline.ok;
  return (
    <div className="b-sheet">
      <div className="b-scroll">
        <div className="b-card">
          <div className="b-slab">
            <CardImage url={reveal.card.imageUrl} name={reveal.card.name} />
          </div>
          <Badge className="b-badge" label="Buyback Price" amount={price} />
        </div>

        {range ? (
          <section className="b-section" aria-label="Borrow">
            <div className="b-row bare">
              <span className="b-label">Borrow</span>
              <span className="b-value big">{formatUsdc(principal)}</span>
            </div>
            <input
              className="b-range"
              type="range"
              aria-label="Amount to borrow"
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
            <p className="b-max">max {formatUsdc(range.max)}</p>
          </section>
        ) : (
          <p className="error">
            This Card is too small to borrow against: the smallest amount to borrow is{" "}
            {formatUsdc(limits.minDraw)}.
          </p>
        )}

        <section className="b-section" aria-label="Trade">
          <div className="b-row bare">
            <span className="b-label">Trade</span>
            <fieldset className="b-pillset" aria-label="Market">
              {MARKET_KEYS.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={market === m}
                  className={market === m ? "b-pill on" : "b-pill"}
                  disabled={busy}
                  onClick={() => setMarket(m)}
                >
                  {m}
                </button>
              ))}
            </fieldset>
          </div>
          <div className="b-pills">
            <fieldset className="b-pillset" aria-label="Direction">
              {(["long", "short"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={side === s}
                  className={side === s ? "b-pill on" : "b-pill"}
                  disabled={busy}
                  onClick={() => setSide(s)}
                >
                  {s === "long" ? "Long" : "Short"}
                </button>
              ))}
            </fieldset>
            <fieldset className="b-pillset" aria-label="Leverage">
              {LEVERAGES.map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={leverage === l}
                  className={leverage === l ? "b-pill on" : "b-pill"}
                  disabled={busy}
                  onClick={() => setLeverage(l)}
                >
                  {l}x
                </button>
              ))}
            </fieldset>
          </div>
          {NETWORK === "devnet" ? <p className="b-note">Simulated on devnet: no order is placed.</p> : null}
        </section>

        <div className="b-rows">
          <div className="b-row">
            <span className="b-label">{market} price</span>
            <span className="b-value">{marketPrice !== undefined ? formatUsdc(marketPrice) : "Reading"}</span>
          </div>
          <div className="b-row">
            <span className="b-label">Entry price</span>
            <span className="b-value">{quote ? `${formatUsdc(quote.entry)} (market)` : "Reading"}</span>
          </div>
          <div className="b-row">
            <span className="b-label">Size</span>
            <span className="b-value">{formatUsdc(quote?.size ?? summary.position)}</span>
          </div>
          <div className="b-row">
            <span className="b-label">Liquidation price</span>
            <span className="b-value">{quote ? formatUsdc(quote.liquidation) : "Reading"}</span>
          </div>
          <div className="b-row">
            <span className="b-label">Fee</span>
            <span className="b-value">{formatUsdc(summary.fee)}</span>
          </div>
          <div className="b-row">
            <span className="b-label">Deadline</span>
            {summary.deadline.ok ? (
              <span className="b-value">
                {formatDeadline(summary.deadline.deadline)}
                <span className="b-chip">{formatTimeLeft(summary.deadline.deadline - now)}</span>
              </span>
            ) : (
              <span className="b-value">Too little time left on this buyback</span>
            )}
          </div>
        </div>

        <div className="b-print">
          <p>
            You owe {owed} by{" "}
            {summary.deadline.ok ? formatDeadline(summary.deadline.deadline) : "the Deadline"}.
          </p>
          <p>If you have not repaid by then, the Card is sold and you receive what is left after the debt.</p>
          {NETWORK !== "mainnet" || termsAvailable(TERMS_AVAILABLE_NOW) ? (
            <p>
              <a href="/terms" target="_blank" rel="noreferrer">
                Terms and risks
              </a>
            </p>
          ) : null}
        </div>
      </div>
      <div className="b-actions">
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
          onClick={() => onBorrow({ principal, market, side, leverage })}
        >
          Borrow {formatUsdc(principal)} and trade
        </button>
        <button type="button" className="link-btn" disabled={busy} onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
