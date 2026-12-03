"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OutcomeTone } from "@/lib/predict/outcome";
import { focusQuietly } from "@/lib/quietFocus";
import { isRunState, type RunState, runDots, runStepNames, runWords } from "@/lib/runWait";
import { BORROW_STEP_WORDS, type BorrowKind, placeWords } from "@/lib/stepWords";
import { dotsOf, type WaitState, waitWords } from "@/lib/wait";
import { Button } from "./Button";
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

export function CardWait({
  state,
  kind,
  amount,
  walletName,
  card,
  plate,
  plateTone = "neutral",
  figures,
  owedSplit,
  actions,
  onFreshPrice,
  onLeave,
  arrival = false,
}: {
  state: WaitState | RunState;
  kind?: BorrowKind;
  amount: string;
  walletName: string;
  card: { address: string; imageUrl?: string; name: string } | null;
  plate?: string;
  plateTone?: OutcomeTone;
  figures?: string[];
  owedSplit?: string;
  actions: WaitAction[];
  onFreshPrice?: () => void;
  onLeave?: () => void;
  arrival?: boolean;
}) {
  useFullScreenFlow("approval");
  const borrow = isRunState(state) ? undefined : state;
  const freshPriceAt = borrow && borrow.phase !== "done" ? borrow.freshPriceAt : undefined;
  const now = useSecondTick(freshPriceAt !== undefined);
  const borrowKind = kind ?? "trade";
  const words = isRunState(state)
    ? runWords(state, { amount, walletName })
    : waitWords(state, { kind: borrowKind, amount, walletName, now });
  const retryAt = borrow?.phase === "failed" ? borrow.freshPriceAt : undefined;
  const retry = useRef(onFreshPrice);
  retry.current = onFreshPrice;
  useEffect(() => {
    if (retryAt === undefined) return;
    const t = setTimeout(() => retry.current?.(), Math.max(0, retryAt - Date.now()));
    return () => clearTimeout(t);
  }, [retryAt]);
  const approving = state.phase === "running" && state.approving;
  const stuck = useStuck(approving);
  const ways =
    stuck && onLeave && !actions.length ? [{ label: "Back", onClick: onLeave, link: true }] : actions;
  const dots = isRunState(state) ? runDots(state) : dotsOf(state);
  const dotNames = isRunState(state)
    ? runStepNames(state.run)
    : [BORROW_STEP_WORDS.secure.name, BORROW_STEP_WORDS.borrow.name, placeWords(borrowKind).name];
  const secured = !isRunState(state) && dots[0] === "done";
  const placed = state.phase === "done";
  const layer = useRef<HTMLDivElement>(null);
  const ended = state.phase !== "running";
  useEffect(() => {
    if (ended && layer.current) focusQuietly(layer.current);
  }, [ended]);
  return createPortal(
    <div
      ref={layer}
      tabIndex={-1}
      className={`card-wait ${state.phase}${arrival ? " arrival" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={waitLabel(state, borrowKind)}
    >
      <div className="card-wait-beam" aria-hidden="true" />
      <div className="card-wait-stage">
        <div className={secured && state.phase !== "failed" ? "card-wait-card secured" : "card-wait-card"}>
          {card ? <CardImage card={card.address} url={card.imageUrl} name={card.name} /> : <Seal />}
          <span className="card-wait-seal" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="5" y="11" width="14" height="10" rx="2" fill="currentColor" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" strokeWidth="2.2" />
            </svg>
          </span>
        </div>
        {placed && plate ? (
          <p className={`card-wait-plate engraved tone-${plateTone}`}>{plate}</p>
        ) : state.phase === "failed" && plate ? (
          <p className="card-wait-plate struck">
            <s>{plate}</s>
          </p>
        ) : (
          <p className="card-wait-plate" aria-hidden="true">
            {"\u00a0"}
          </p>
        )}
        <ol className="card-wait-dots" aria-label="Steps">
          {dots.map((d, i) => (
            <li key={dotNames[i]} className={`wait-dot ${d}`}>
              <span className="visually-hidden">
                {dotNames[i]}:{" "}
                {d === "done" ? "done" : d === "now" ? "in progress" : d === "failed" ? "stopped" : "to come"}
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
        <p className="card-wait-line" role="status" aria-live="polite">
          {words.line}
        </p>
        {words.hint ? <p className="card-wait-hint">{words.hint}</p> : null}
        {state.phase === "failed" && owedSplit ? <p className="card-wait-split">{owedSplit}</p> : null}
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
                variant={a.link ? "quiet" : a.destructive ? "destructive" : i === 0 ? "primary" : "secondary"}
                size={a.link ? "text" : i === 0 ? "default" : "compact"}
                {...(a.href !== undefined ? { href: a.href } : { onClick: a.onClick })}
              >
                {a.label}
              </Button>
            ))}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

function waitLabel(state: WaitState | RunState, kind: BorrowKind): string {
  if (!isRunState(state)) return placeWords(kind).doing("");
  return {
    sell: "Selling your Card",
    repay: "Repaying your Loan",
    giveup: "Giving up your Card",
    collect: "Collecting your share",
    close: "Closing your trade",
    claim: "Claiming your winnings",
  }[state.run];
}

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

function useSecondTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}
