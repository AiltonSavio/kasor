"use client";

import { useEffect, useEffectEvent } from "react";
import type { LoanRef } from "../loanRef";
import { settleKept } from "./pending";
import type { Position } from "./position";

const SETTLE_EVERY_MS = 4_000;

export function useSettlePending(
  ref: LoanRef | undefined,
  kept: Position | null | undefined,
  onSettled: (next: Position | null) => void,
) {
  const told = useEffectEvent(onSettled);
  const signature = kept?.pending?.signature;
  const card = ref?.card;
  const loanNumber = ref?.loanNumber;
  const askAgain = useEffectEvent(() => {
    if (!ref || !kept?.pending) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      try {
        const next = await settleKept(ref, kept);
        if (!active) return;
        if (next !== kept) return told(next);
      } catch {}
      if (active) timer = setTimeout(ask, SETTLE_EVERY_MS);
    };
    void ask();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  });
  useEffect(() => {
    if (card === undefined || loanNumber === undefined || signature === undefined) return;
    return askAgain();
  }, [card, loanNumber, signature]);
}
