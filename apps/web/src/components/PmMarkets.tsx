"use client";
import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { type Market, marketQuote, type PmPick, type PmSide } from "@/lib/pm/market";

export function PmMarkets({
  amount,
  deadline,
  fee,
  disabled,
  onBuy,
}: {
  amount?: bigint;
  deadline?: bigint;
  fee?: bigint;
  disabled: boolean;
  onBuy: (pick: PmPick) => void;
}) {
  const [markets, setMarkets] = useState<Market[]>();
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState("");
  const [side, setSide] = useState<PmSide>("yes");
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const res = await fetch("/api/pm/markets", { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted) {
          setMarkets(data.markets);
          setSelected((current) => current || data.markets[0]?.market || "");
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void refresh();
    const id = setInterval(refresh, 10000);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, []);
  const market = markets?.find((m) => m.market === selected);
  if (error) return <p role="status">Markets could not be read. Trying again shortly.</p>;
  if (!markets?.length) return <p role="status">{markets ? "No open Kasor markets." : "Reading markets…"}</p>;
  if (!market)
    return (
      <div className="predict-detail">
        <p>Your selected market is no longer open. Select another market.</p>
        {markets.map((m) => (
          <button
            className="btn secondary"
            type="button"
            key={m.market}
            onClick={() => setSelected(m.market)}
          >
            {m.title}
          </button>
        ))}
      </div>
    );
  const now = Math.floor(Date.now() / 1000);
  const quote = (s: PmSide) => {
    try {
      return marketQuote(market, s, Number(amount), now);
    } catch {
      return undefined;
    }
  };
  const quotes = { yes: quote("yes"), no: quote("no") };
  const terms = quotes[side];
  return (
    <section className="predict-detail pm-markets" aria-label="Prediction">
      <label className="pm-market-label">
        Market{" "}
        <select value={market.market} onChange={(e) => setSelected(e.target.value)}>
          {markets?.map((m) => (
            <option key={m.market} value={m.market}>
              {m.title}
            </option>
          ))}
        </select>
      </label>
      <p>Market closes {formatDeadline(BigInt(market.end))}. Kasor posts the result after close.</p>
      <div className="ticket-actions">
        {(["yes", "no"] as const).map((s) => (
          <button
            className={s === side ? "btn primary" : "btn secondary"}
            type="button"
            key={s}
            aria-pressed={s === side}
            onClick={() => setSide(s)}
          >
            {s.toUpperCase()} {quotes[s] ? `${(100 * quotes[s].price).toFixed(1)}¢` : ""}
          </button>
        ))}
      </div>
      {terms && (
        <p>
          Estimated payout if {side.toUpperCase()} wins <strong>{formatUsdc(BigInt(terms.payout))}</strong>.
          Swap fee {formatUsdc(BigInt(terms.fee))} included. Minimum payout{" "}
          {formatUsdc(BigInt(terms.minimum))}. A loss pays $0.
        </p>
      )}
      {deadline && (
        <p>
          Repay by {formatDeadline(deadline)}
          {fee !== undefined && amount !== undefined
            ? ` · Borrow fee ${formatOwed(fee)} · Owed ${formatOwed(amount + fee)}`
            : ""}
          .{" "}
          {BigInt(market.end) > deadline
            ? "Your Loan is due before this market closes."
            : "The market result does not extend your Loan."}
        </p>
      )}
      <button
        className="btn primary"
        type="button"
        disabled={disabled || !terms}
        onClick={() =>
          terms && onBuy({ market: market.market, side, minimum: terms.minimum, title: market.title })
        }
      >
        Borrow and buy {side.toUpperCase()}
      </button>
    </section>
  );
}
