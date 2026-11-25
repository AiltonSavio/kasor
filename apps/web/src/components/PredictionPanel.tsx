"use client";

import type { PredictChoice } from "@/lib/predict/markets";
import { gapWords } from "@/lib/predict/switches";
import { closesIn, eventMode, formatCents, leadPrices, type Outcome, outcomesOf } from "@/lib/predict/view";

export type FeedState = "loading" | "error" | "ready";

const KIND_WORD: Record<PredictChoice["kind"], string> = {
  sports: "Game",
  crypto: "Crypto",
  round: "BTC round",
};

function Chevron() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="predict-chevron"
    >
      <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** Step one: up to six events as compact rows, or the loading, error and nothing-fits states. */
export function PredictionList({
  state,
  choices,
  now,
  selectedId,
  disabled,
  onSelect,
  onRetry,
  onBackToPerps,
  gapSeconds,
}: {
  state: FeedState;
  choices: PredictChoice[];
  now: bigint;
  selectedId?: string;
  disabled?: boolean;
  onSelect: (eventId: string) => void;
  onRetry: () => void;
  onBackToPerps: () => void;
  /** How long before the Deadline a market must close on this network; the sentence below reads the same constant the rule does. */
  gapSeconds: bigint;
}) {
  if (state === "loading") {
    return (
      <div className="predict-list" aria-busy="true">
        <h2 className="predict-heading">Choose an event</h2>
        <p className="muted" role="status">
          Looking for markets that fit this Card
        </p>
        <ul className="predict-rows">
          {[0, 1, 2].map((i) => (
            <li key={i} className="predict-row predict-skeleton" aria-hidden="true" />
          ))}
        </ul>
      </div>
    );
  }
  if (state === "error") {
    return (
      <div className="predict-list">
        <h2 className="predict-heading">Choose an event</h2>
        <p className="error" role="alert">
          We could not load the markets. Try again in a moment.
        </p>
        <div className="predict-actions">
          <button type="button" className="btn small" onClick={onRetry}>
            Try again
          </button>
          <button type="button" className="btn-quiet" onClick={onBackToPerps}>
            Back to Perps
          </button>
        </div>
      </div>
    );
  }
  if (choices.length === 0) {
    return (
      <div className="predict-list">
        <h2 className="predict-heading">No market closes early enough for this Card's Deadline</h2>
        <p className="muted">
          A market has to close at least {gapWords(gapSeconds)} before you repay by, so its result is in
          first. You can still borrow on Perps.
        </p>
        <div className="predict-actions">
          <button type="button" className="btn small" onClick={onBackToPerps}>
            Back to Perps
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="predict-list">
      <h2 className="predict-heading">Choose an event</h2>
      <ul className="predict-rows stagger">
        {choices.map((c) => (
          <li key={c.eventId}>
            <button
              type="button"
              className={c.eventId === selectedId ? "predict-row on" : "predict-row"}
              aria-pressed={c.eventId === selectedId}
              disabled={disabled}
              onClick={() => onSelect(c.eventId)}
            >
              <span className="predict-row-main">
                <span className="predict-row-title">{c.title}</span>
                <span className="predict-row-meta">
                  <span className="predict-chip">{closesIn(c.closeTime, now)}</span>
                  <span className="predict-kind">{KIND_WORD[c.kind]}</span>
                </span>
                <span className="predict-lead">
                  {leadPrices(c)
                    .slice(0, 2)
                    .map((p) => (
                      <span key={p.label} className="predict-lead-cell">
                        <span className="predict-lead-name">{p.label}</span>
                        <span className={`predict-price tone-${p.tone}`}>{p.text}</span>
                      </span>
                    ))}
                </span>
              </span>
              <Chevron />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Step two's top: the event's title, a strike selector for a price event, and the two outcomes as large buttons. */
export function PredictionOutcomes({
  choice,
  strikeId,
  outcomeKey,
  disabled,
  onStrike,
  onOutcome,
}: {
  choice: PredictChoice;
  strikeId: string | undefined;
  outcomeKey: string | undefined;
  disabled?: boolean;
  onStrike: (marketId: string) => void;
  onOutcome: (key: string) => void;
}) {
  const strikes = eventMode(choice) === "strikes";
  const outcomes: Outcome[] = outcomesOf(choice, strikeId);
  const activeStrike = outcomes[0]?.marketId ?? strikeId;
  return (
    <div className="predict-outcomes">
      <h2 className="predict-heading">{choice.title}</h2>
      {strikes ? (
        <label className="strike-field">
          <span className="stat-label">Price level</span>
          <select
            className="strike-select"
            value={activeStrike}
            disabled={disabled}
            onChange={(e) => onStrike(e.target.value)}
          >
            {choice.options.map((o) => (
              <option key={o.marketId} value={o.marketId}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <fieldset className="outcome-btns" aria-label="Outcome">
        {outcomes.map((o) => {
          const key = `${o.marketId}:${o.side}`;
          const on = key === outcomeKey;
          const tone = strikes ? o.side : "pick";
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              disabled={disabled}
              className={`outcome-btn tone-${tone}${on ? " on" : ""}`}
              onClick={() => onOutcome(key)}
            >
              <span className="outcome-label">{o.label}</span>
              <span className="outcome-price">{formatCents(o.price)}</span>
            </button>
          );
        })}
      </fieldset>
    </div>
  );
}
