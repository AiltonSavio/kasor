"use client";

import type { ReactNode } from "react";
import type { PredictChoice } from "@/lib/predict/markets";
import { answerTone, outcomeIcon, questionOf, sublineOf } from "@/lib/predict/question";
import { gapWords } from "@/lib/predict/switches";
import { closesIn, eventMode, formatCents, leadPrices, type Outcome, outcomesOf } from "@/lib/predict/view";
import { Button } from "./Button";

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

export function MarketRow({
  title,
  selected,
  disabled,
  onSelect,
  children,
  footer,
}: {
  title: string;
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
  /** Under the row's button, not inside it: a link cannot sit inside a button. */
  footer?: ReactNode;
}) {
  return (
    <li>
      <button
        type="button"
        className={selected ? "predict-row on" : "predict-row"}
        aria-pressed={selected}
        disabled={disabled}
        onClick={onSelect}
      >
        <span className="predict-row-main">
          <span className="predict-row-title">{title}</span>
          {children}
        </span>
        <Chevron />
      </button>
      {footer}
    </li>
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
          <Button size="small" onClick={onRetry}>
            Try again
          </Button>
          <Button size="compact" onClick={onBackToPerps}>
            Back to Perps
          </Button>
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
          <Button size="small" onClick={onBackToPerps}>
            Back to Perps
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="predict-list">
      <h2 className="predict-heading">Choose an event</h2>
      <ul className="predict-rows stagger">
        {choices.map((c) => (
          <MarketRow
            key={c.eventId}
            title={c.title}
            selected={c.eventId === selectedId}
            disabled={disabled}
            onSelect={() => onSelect(c.eventId)}
          >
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
          </MarketRow>
        ))}
      </ul>
    </div>
  );
}

/** The arrow of an answer key. */
function KeyArrow({ dir }: { dir: "up" | "down" }) {
  return (
    <svg className="answer-icon" width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={dir === "up" ? "M12 20V5M5.5 11.5L12 5l6.5 6.5" : "M12 4v15M5.5 12.5L12 19l6.5-6.5"}
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Step two's top (round 19, "B · The question"): the market asked as a question in the serif, a small line with the series and
 * when it closes, a strike selector for a price event, and the answers as big stacked keys: a physical pill with an arrow, the
 * answer and its price, brass with a check when picked. They look nothing like the plain figures under them.
 */
export function PredictionOutcomes({
  choice,
  strikeId,
  outcomeKey,
  closes,
  disabled,
  onStrike,
  onOutcome,
}: {
  choice: PredictChoice;
  strikeId: string | undefined;
  outcomeKey: string | undefined;
  /** "closes in 5 min" */
  closes: string;
  disabled?: boolean;
  onStrike: (marketId: string) => void;
  onOutcome: (key: string) => void;
}) {
  const strikes = eventMode(choice) === "strikes";
  const outcomes: Outcome[] = outcomesOf(choice, strikeId);
  const activeStrike = outcomes[0]?.marketId ?? strikeId;
  const strikeLabel = strikes ? choice.options.find((o) => o.marketId === activeStrike)?.label : undefined;
  return (
    <div className="predict-outcomes">
      <h2 className="predict-question">{questionOf(choice.title, strikeLabel)}</h2>
      <p className="predict-subline">{sublineOf(choice.title, choice.kind, closes)}</p>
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
      <fieldset className="answer-keys" aria-label="Your answer">
        {outcomes.map((o) => {
          const key = `${o.marketId}:${o.side}`;
          return (
            <AnswerKey
              key={key}
              label={o.label}
              price={formatCents(o.price)}
              on={key === outcomeKey}
              disabled={disabled}
              onClick={() => onOutcome(key)}
            />
          );
        })}
      </fieldset>
    </div>
  );
}

export function AnswerKey({
  label,
  price,
  on,
  disabled,
  onClick,
}: {
  label: string;
  price: string;
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  const icon = outcomeIcon(label);
  const tone = answerTone(label);
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      className={`outcome-btn answer-key${on ? " on" : ""}${tone ? ` tone-${tone}` : ""}`}
      onClick={onClick}
    >
      {icon ? <KeyArrow dir={icon} /> : null}
      <span className="answer-label">{label}</span>
      {on ? (
        <svg
          className="answer-check"
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M5 12.5l4.5 4.5L19 7.5"
            stroke="currentColor"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : null}
      <span className="answer-price">{price}</span>
    </button>
  );
}
