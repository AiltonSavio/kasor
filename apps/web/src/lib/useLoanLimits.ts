"use client";

import { useEffect, useState } from "react";
import { DECLARED_LIMITS, type Limits, type LoanTerms } from "./borrow";

let read: Promise<Limits> | undefined;

export function useLoanLimits(): LoanTerms {
  const [limits, setLimits] = useState<LoanTerms>(DECLARED_LIMITS);
  useEffect(() => {
    let live = true;
    read ??= import("./chain")
      .then(({ readLimits }) => readLimits())
      .then(
        (r) => r.limits,
        (error: unknown) => {
          read = undefined;
          throw error;
        },
      );
    read.then(
      (l) => {
        if (live) setLimits(l);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);
  return limits;
}
