"use client";

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { ExitIntent, LoanPorts } from "@/lib/loanModel";
import { browserLoanPorts } from "@/lib/loanModel/browserPorts";
import { openLoanModel } from "@/lib/loanModel/runner";

const LoanPortsContext = createContext<LoanPorts | undefined>(undefined);

/** Fixtures and tests hand the open Loan model their own ports. */
export const LoanPortsProvider = LoanPortsContext.Provider;

let browser: LoanPorts | undefined;

export function useLoanPorts(): LoanPorts {
  const given = useContext(LoanPortsContext);
  if (given) return given;
  browser ??= browserLoanPorts();
  return browser;
}

/** Subscribe to the open Loan model of one Card, for one viewer. */
export function useOpenLoan(
  card: string,
  input: { viewer?: string; catchUp?: boolean; intent?: ExitIntent },
) {
  const ports = useLoanPorts();
  const { viewer } = input;
  // biome-ignore lint/correctness/useExhaustiveDependencies: catchUp and intent only seed a new model
  const model = useMemo(() => openLoanModel({ card, ...input }, ports), [card, viewer, ports]);
  useEffect(() => {
    model.start();
    return () => model.stop();
  }, [model]);
  const screen = useSyncExternalStore(model.subscribe, model.get, model.get);
  return { screen, model, ports };
}
