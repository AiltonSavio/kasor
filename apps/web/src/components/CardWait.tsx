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

/** A way on from the wait; `link` draws it as a plain text link (the least of three, or Back while the wait counts down); `destructive` is the one that costs the Player the Card. */
export type WaitAction = {
  label: string;
  onClick?: () => void;
  /** A way on that is an address, not an action: drawn as a link that looks like a button. */
  href?: string;
  link?: boolean;
  destructive?: boolean;
};

/** How long the wallet may be asked before the wait offers a way out. */
export const WALLET_PATIENCE_MS = 20_000;

/**
 * The wait after Place bet or Open trade (round 19, "B · The Card takes the stage"). The page blurs and dims, the Card rises
 * under the spotlight, and the run's real steps tick off under it: a brass seal locks onto the slab once it is secured, a brass
 * plate under it engraves the position once it is placed, three dots joined by a hairline show where the run is, one line names
 * the step and a steel hint asks for the wallet only while it waits for it. Success draws a brass check and names the result
 * with its figures; a failure says what happened and offers the way on, primary first. No step log over a button any more.
 * Transforms and opacity only; under reduced motion everything fades.
 */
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
  /** The borrow run's state, or the state of a Sell, Repay, Give up or Collect run: the same screen for all of them. */
  state: WaitState | RunState;
  /** The borrow run's kind; a single-action run says its own. */
  kind?: BorrowKind;
  /** "$15.61" */
  amount: string;
  walletName: string;
  card: { address: string; imageUrl?: string; name: string } | null;
  /** What the plate under the Card engraves once the position is placed: "Long SOL · 3x · $15.61", "Up · $15.61". */
  plate?: string;
  /** A bet's plate takes its outcome's colour: Up and Yes green, Down and No red. */
  plateTone?: OutcomeTone;
  /** The result's figures in plain text, shown with success: "Entry $71.21", "Liquidation $47.47". */
  figures?: string[];
  /** After a failure that left a Loan: what repaying it is made of, "$15.61 borrowed + $0.15 fee". */
  owedSplit?: string;
  /** The ways on, primary first: once the run has ended, and Back while it waits for a fresh price. */
  actions: WaitAction[];
  /** Called once when a refusal's fresh price is ready while this wait is still on screen: the borrow goes on by itself. */
  onFreshPrice?: () => void;
  /** Leaves a run that waits for the wallet and has waited long (the sign never settles): a quiet Back, claiming nothing. */
  onLeave?: () => void;
  /** Ticket 77: the wait Borrow & take lands on, standing in for the borrow's own until that one is on screen. */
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
  // a borrow's Card is locked once it is secured; a single action's Card has nothing to lock
  const secured = !isRunState(state) && dots[0] === "done";
  const placed = state.phase === "done";
  const layer = useRef<HTMLDivElement>(null);
  const ended = state.phase !== "running";
  useEffect(() => {
    // Focus moves to the wait itself, not to a button: a keyboard reaches the actions with Tab, and a touch shows no ring.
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
          // what was tried, struck through: an empty plate would read as broken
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

/** What a screen reader hears the dialog is: the run it shows. */
function waitLabel(state: WaitState | RunState, kind: BorrowKind): string {
  if (!isRunState(state)) return placeWords(kind).doing("");
  return {
    sell: "Selling your Card",
    repay: "Repaying your Loan",
    giveup: "Giving up your Card",
    collect: "Collecting your share",
    close: "Closing your trade",
  }[state.run];
}

/** True once the wallet has been asked for `WALLET_PATIENCE_MS` without answering; false again when it answers. */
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

/** The time now (ms), read again every second while `on`, so a countdown on screen moves. */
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
