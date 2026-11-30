"use client";
import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { formatOwed, formatUsdc } from "@/lib/money";
import { type Market, marketQuote, type PmPick, type PmSide } from "@/lib/pm/market";
import type { TicketSelection } from "@/lib/ticketAddress";
import { Button } from "./Button";

export function PmMarkets({
  selection,
  onSelect,
  amount,
  deadline,
  fee,
  disabled,
  onBuy,
}: {
  selection: Extract<TicketSelection, { tab: "predictions" }>;
  onSelect: (next: Extract<TicketSelection, { tab: "predictions" }>) => void;
  amount?: bigint;
  deadline?: bigint;
  fee?: bigint;
  disabled: boolean;
  onBuy: (pick: PmPick) => void;
}) {
  const [feed, setFeed] = useState<{ markets: Market[]; closed?: string[] }>();
  const markets = feed?.markets;
  const [error, setError] = useState(false);
  const { market: selected, side } = selection;
  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      try {
        const res = await fetch("/api/pm/markets", { signal: controller.signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!controller.signal.aborted) {
          setFeed(data);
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
  const closed = !!selected && feed?.closed?.includes(selected);
  const market = markets?.find((m) => m.market === selected) ?? (closed ? undefined : markets?.[0]);
  useEffect(() => {
    if (market && market.market !== selected) onSelect({ tab: "predictions", market: market.market, side });
  }, [market, selected, side, onSelect]);
  if (error) return <p role="status">Markets could not be read. Trying again shortly.</p>;
  if (closed)
    return (
      <div className="predict-detail">
        <p role="status">
          Your selected market has closed.{" "}
          {markets?.length ? "Select another market." : "No open Kasor markets."}
        </p>
        {markets?.map((m) => (
          <Button key={m.market} onClick={() => onSelect({ ...selection, market: m.market })}>
            {m.title}
          </Button>
        ))}
      </div>
    );
  if (!market) return <p role="status">{markets ? "No open Kasor markets." : "Reading markets…"}</p>;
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
        <select value={market.market} onChange={(e) => onSelect({ ...selection, market: e.target.value })}>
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
          <Button
            size="chip"
            selected={s === side}
            key={s}
            onClick={() => onSelect({ ...selection, market: market.market, side: s })}
          >
            {s.toUpperCase()} {quotes[s] ? `${(100 * quotes[s].price).toFixed(1)}¢` : ""}
          </Button>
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
      <Button
        variant="primary"
        disabled={disabled || !terms}
        onClick={() =>
          terms &&
          onBuy({
            market: market.market,
            side,
            minimum: terms.minimum,
            title: market.title,
            end: market.end,
          })
        }
      >
        Borrow and buy {side.toUpperCase()}
      </Button>
    </section>
  );
}
