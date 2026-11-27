"use client";

import { useEffect, useState } from "react";
import { type Limits, SPEC_LIMITS } from "./borrow";
import { readLimits } from "./chain";

let read: Promise<Limits> | undefined;

/**
 * The Config's Loan limits, read once per page load and shared by every screen that states them. Until the read lands it is
 * the spec's table, which states the same limits, so a figure does not change under the Player's eyes.
 */
export function useLoanLimits(): Limits {
  const [limits, setLimits] = useState<Limits>(SPEC_LIMITS);
  useEffect(() => {
    let live = true;
    read ??= readLimits().then((r) => r.limits);
    void read.then((l) => {
      if (live) setLimits(l);
    });
    return () => {
      live = false;
    };
  }, []);
  return limits;
}
