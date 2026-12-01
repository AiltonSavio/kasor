"use client";

import { useEffect, useRef } from "react";
import type { LoanRef } from "../loanRef";
import { settleKept } from "./pending";
import type { Position } from "./position";

/** How often a pending bet is asked about again while its screen is open. */
const SETTLE_EVERY_MS = 4_000;

/**
 * Settles a bet kept pending under its signature from the chain, asking again until it is placed, still to buy or gone, for as
 * long as the screen is open. `onSettled` hears what it became. Used on the open Loan's screen and on a deposited Card's screen,
 * where a tab closed between signing and sending comes back.
 */
export function useSettlePending(
  ref: LoanRef | undefined,
  kept: Position | null | undefined,
  onSettled: (next: Position | null) => void,
) {
  const told = useRef(onSettled);
  told.current = onSettled;
  const signature = kept?.pending?.signature;
  // biome-ignore lint/correctness/useExhaustiveDependencies: asks again only when the Loan or the pending signature changes
  useEffect(() => {
    if (!ref || !kept?.pending) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      try {
        const next = await settleKept(ref, kept);
        if (!active) return;
        if (next !== kept) return told.current(next);
      } catch {
        // a read that failed says nothing: asked again below
      }
      if (active) timer = setTimeout(ask, SETTLE_EVERY_MS);
    };
    void ask();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [ref?.card, ref?.loanNumber, signature]);
}
