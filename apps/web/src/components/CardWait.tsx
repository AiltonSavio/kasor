"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OutcomeTone } from "@/lib/predict/outcome";
import { focusQuietly } from "@/lib/quietFocus";
import { type RunState, runDots, runStepNames, runWords } from "@/lib/runWait";
import type { DotState } from "@/lib/wait";
import { Button } from "./Button";
import type { BorrowView } from "./borrowWords";
import { CardImage } from "./CardImage";
import { Seal } from "./Seal";
import { useFullScreenFlow } from "./useNav";

export type WaitAction = {
  label: string;
  onClick?: () => void;
  href?: string;
  link?: boolean;
  destructive?: boolean;
};

export const WALLET_PATIENCE_MS = 20_000;

type Card = { address: string; imageUrl?: string; name: string } | null;

/** What a wait shows: a run's own state (Sell, Repay...) or the Borrow wait's words (`borrowWords`). */
type Shows =
  | { state: RunState; amount: string; walletName: string }
  | { borrow: Pick<BorrowView, Exclude<keyof BorrowView, "buttons">> };

type Shown = {
  phase: "running" | "done" | "failed";
  label: string;
  dots: DotState[];
  dotNames: string[];
  line: string;
  hint?: string;
  plate?: string;
  tone: OutcomeTone;
  figures?: string[];
  owedSplit?: string;
  approving: boolean;
  secured: boolean;
};

function shownOf(shows: Shows): Shown {
  if ("borrow" in shows) return { ...shows.borrow, secured: shows.borrow.dots[0] === "done" };
  const { state } = shows;
  return {
    phase: state.phase,
    label: RUN_LABEL[state.run],
    dots: runDots(state),
    dotNames: runStepNames(state.run),
    ...runWords(state, { amount: shows.amount, walletName: shows.walletName }),
    tone: "neutral",
    approving: state.phase === "running" && state.approving,
    secured: false,
  };
}

export function CardWait({
  card,
  actions,
  onLeave,
  arrival = false,
  atOnce = false,
  ...shows
}: Shows & {
  card: Card;
  actions: WaitAction[];
  onLeave?: () => void;
  arrival?: boolean;
  /** Shown in place of the loading cover: no second fade in. */
  atOnce?: boolean;
}) {
  useFullScreenFlow("approval");
  const shown = shownOf(shows as Shows);
  const { phase, plate, figures, owedSplit } = shown;
  const stuck = useStuck(shown.approving);
  const ways =
    stuck && onLeave && !actions.length ? [{ label: "Back", onClick: onLeave, link: true }] : actions;
  const placed = phase === "done";
  const hint = shown.hint ? <p className="card-wait-hint">{shown.hint}</p> : null;
  const column = useRef<HTMLDivElement>(null);
  const ended = phase !== "running";
  useEffect(() => {
    if (ended && column.current) focusQuietly(column.current);
  }, [ended]);
  return createPortal(
    <div
      className={`card-wait ${phase}${arrival ? " arrival" : ""}${atOnce ? " at-once" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={shown.label}
    >
      <div ref={column} tabIndex={-1} className="card-wait-column">
        <div className="card-wait-beam" aria-hidden="true" />
        <div className="card-wait-stage">
          <div className={shown.secured && phase !== "failed" ? "card-wait-card secured" : "card-wait-card"}>
            {card ? <CardImage card={card.address} url={card.imageUrl} name={card.name} /> : <Seal />}
            <span className="card-wait-seal" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" />
                <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2.2" />
              </svg>
            </span>
          </div>
          {placed && plate ? (
            <p className={`card-wait-plate engraved tone-${shown.tone}`}>{plate}</p>
          ) : phase === "failed" && plate ? (
            <p className="card-wait-plate struck">
              <s>{plate}</s>
            </p>
          ) : (
            <p className="card-wait-plate" aria-hidden="true">
              {"\u00a0"}
            </p>
          )}
          <ol className="card-wait-dots" aria-label="Steps">
            {shown.dots.map((d, i) => (
              <li
                key={shown.dotNames[i]}
                className={`wait-dot ${d}`}
                aria-current={d === "now" ? "step" : undefined}
              >
                <span className="visually-hidden">
                  {shown.dotNames[i]}:{" "}
                  {d === "done"
                    ? "done"
                    : d === "now"
                      ? "in progress"
                      : d === "failed"
                        ? "stopped"
                        : "to come"}
                </span>
                {d === "done" ? (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M5 12.5l4.5 4.5L19 7.5"
                      stroke="currentColor"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : null}
              </li>
            ))}
          </ol>
          {placed ? (
            <svg
              className="card-wait-check"
              width="40"
              height="40"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                className="card-wait-check-path"
                d="M5 12.5l4.5 4.5L19 7.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          ) : null}
          <div role="status" aria-atomic="true">
            <p className="card-wait-line">{shown.line}</p>
            {phase === "running" ? hint : null}
          </div>
          {phase !== "running" ? hint : null}
          {phase === "failed" && owedSplit ? <p className="card-wait-split">{owedSplit}</p> : null}
          {placed && figures?.length ? (
            <p className="card-wait-figures">
              {figures.map((f) => (
                <span key={f}>{f}</span>
              ))}
            </p>
          ) : null}
          {ways.length ? (
            <div className="card-wait-actions">
              {ways.map((a, i) => (
                <Button
                  key={a.label}
                  variant={
                    a.link ? "quiet" : a.destructive ? "destructive" : i === 0 ? "primary" : "secondary"
                  }
                  size={a.link ? "text" : i === 0 ? "default" : "compact"}
                  {...(a.href !== undefined ? { href: a.href } : { onClick: a.onClick })}
                >
                  {a.label}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}

const RUN_LABEL: Record<RunState["run"], string> = {
  sell: "Selling your Card",
  repay: "Repaying your Loan",
  giveup: "Giving up your Card",
  collect: "Collecting your share",
  close: "Closing your trade",
  claim: "Claiming your winnings",
};

function useStuck(approving: boolean): boolean {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    setStuck(false);
    if (!approving) return;
    const t = setTimeout(() => setStuck(true), WALLET_PATIENCE_MS);
    return () => clearTimeout(t);
  }, [approving]);
  return stuck;
}
