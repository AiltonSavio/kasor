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
