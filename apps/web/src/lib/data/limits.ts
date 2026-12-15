"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import { DECLARED_LIMITS, type LoanTerms } from "../borrow";
import { SHOWN_FOR } from "./client";

/** The Config's lending limits, the Pool's funds and what is lent, from the chain. */
export const loanLimitsRead = () =>
  queryOptions({
    queryKey: ["loan-limits"],
    queryFn: async () => (await import("../chain")).readLimits(),
    staleTime: SHOWN_FOR.loanLimits,
  });

/** The limits to show: the declared ones until the chain's arrive. */
export function useLoanLimits(): LoanTerms {
  return useQuery(loanLimitsRead()).data?.limits ?? DECLARED_LIMITS;
}

/** A promotional amount requires an explicit yes, including on networks without an Attestor. */
export const borrowingAvailableRead = () =>
  queryOptions({
    queryKey: ["borrowing-available"],
    queryFn: async () => {
      const response = await fetch("/api/attest/capabilities", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not check borrowing availability");
      return (await response.json())?.borrowing === true;
    },
    staleTime: SHOWN_FOR.loanLimits,
  });
