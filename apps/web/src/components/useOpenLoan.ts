"use client";

import { type QueryClient, type QueryKey, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { cardInfoRead, cardLoanRead } from "@/lib/data/cards";
import { SHOWN_FOR } from "@/lib/data/client";
import { shownFromSavedCopy } from "@/lib/data/savedVisit";
import { claimRead, usdcRead } from "@/lib/data/wallet";
import type { ExitIntent, LoanPorts } from "@/lib/loanModel";
import { browserLoanPorts } from "@/lib/loanModel/browserPorts";
import type { Observation } from "@/lib/loanModel/facts";
import { openLoanModel } from "@/lib/loanModel/runner";

const LoanPortsContext = createContext<LoanPorts | undefined>(undefined);

/** Fixtures and tests hand the open Loan model their own ports. */
export const LoanPortsProvider = LoanPortsContext.Provider;

const browser = new WeakMap<QueryClient, LoanPorts>();

export function useLoanPorts(): LoanPorts {
  const given = useContext(LoanPortsContext);
  const client = useQueryClient();
  if (given) return given;
  let ports = browser.get(client);
  if (!ports) {
    ports = browserLoanPorts(client);
    browser.set(client, ports);
  }
  return ports;
}

/**
 * The Loan, the Card and the wallet's balances the cache heard of in the last moments (the Card's screen read them on
 * its way here), handed to the model as if it had read them: it reads them next on its own schedule, not again at once.
 * Nothing from the copy of the last visit saved on the device is handed over, however recent.
 * Right after a Borrow the Loan is left out: the model then waits for the chain to catch up with what it reads itself.
 */
function handOver(
  model: { observe(o: Observation): void },
  client: QueryClient,
  input: { card: string; viewer?: string; catchUp?: boolean },
  now: number,
) {
  const take = (key: QueryKey, of: "loan" | "info" | "claim" | "usdc") => {
    const state = client.getQueryState(key);
    if (
      state?.data === undefined ||
      state.isInvalidated ||
      now - state.dataUpdatedAt > SHOWN_FOR.loanArrival ||
      shownFromSavedCopy(client, key)
    )
      return;
    model.observe({ of, at: state.dataUpdatedAt, value: state.data } as Observation);
  };
  const { card, viewer, catchUp } = input;
  if (!catchUp) take(cardLoanRead(card).queryKey, "loan");
  take(cardInfoRead(card, viewer).queryKey, "info");
  if (viewer) {
    take(claimRead(viewer).queryKey, "claim");
    take(usdcRead(viewer).queryKey, "usdc");
  }
}

/** Subscribe to the open Loan model of one Card, for one viewer. */
export function useOpenLoan(
  card: string,
  input: { viewer?: string; catchUp?: boolean; intent?: ExitIntent },
) {
  const ports = useLoanPorts();
  const client = useQueryClient();
  const { viewer, catchUp, intent } = input;
  const model = useMemo(
    () => openLoanModel({ card, viewer, catchUp, intent }, ports),
    [card, viewer, catchUp, intent, ports],
  );
  useEffect(() => {
    handOver(model, client, { card, viewer, catchUp }, ports.clock.now());
    model.start();
    return () => model.stop();
  }, [model, client, card, viewer, catchUp, ports]);
  const screen = useSyncExternalStore(model.subscribe, model.get, model.get);
  return { screen, model, ports };
}
