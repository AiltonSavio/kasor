"use client";

import { useEffect, useState } from "react";
import { DECLARED_LIMITS, type Limits, type LoanTerms } from "./borrow";
import { readLimits } from "./chain";

let read: Promise<Limits> | undefined;

/**
 * The Config's Loan limits, read once per page load and shared by every screen that states them. Until the read lands (or
 * when it fails) it is what this network's Config is declared with (`NETWORKS` in lib/config), so a figure does not change
 * under the Player's eyes.
 */
export function useLoanLimits(): LoanTerms {
  const [limits, setLimits] = useState<LoanTerms>(DECLARED_LIMITS);
  useEffect(() => {
    let live = true;
    read ??= readLimits().then(
      (r) => r.limits,
      (error: unknown) => {
        read = undefined; // the next screen that opens asks the chain again
        throw error;
      },
    );
    read.then(
      (l) => {
        if (live) setLimits(l);
      },
      () => undefined, // the declared figures stay up: this hook only states amounts, never a Loan's length
    );
    return () => {
      live = false;
    };
  }, []);
  return limits;
}
