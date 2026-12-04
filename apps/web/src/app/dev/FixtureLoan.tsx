"use client";

import { useState } from "react";
import { OpenLoan } from "@/components/LoanLayout";
import { EndedLoan } from "@/components/LoanView";
import { TradeSteps, tradeVenue } from "@/components/TradeSteps";
import { LoanPortsProvider, useOpenLoan } from "@/components/useOpenLoan";
import type { Receipt } from "@/lib/receipts";
import { CARD, IDLE_ACTIONS, type LoanWorld, PLAYER, worldPorts } from "../../../test/fixtures/loan-worlds";

/** A Loan screen as the real open Loan model derives it from a fixture world, at the page's clock. */
export function FixtureLoan({ world }: { world: LoanWorld }) {
  const [{ ports }] = useState(() => worldPorts(world, Date.now()));
  return (
    <LoanPortsProvider value={ports}>
      <Derived receipt={world.receipt} />
    </LoanPortsProvider>
  );
}

function Derived({ receipt }: { receipt: Receipt }) {
  const { screen } = useOpenLoan(CARD, { viewer: PLAYER });
  if (screen.kind === "open") {
    const trade = tradeVenue(screen.venue);
    return (
      <OpenLoan
        screen={screen}
        actions={IDLE_ACTIONS}
        receipt={receipt}
        steps={trade ? <TradeSteps trade={trade.trade} practice={trade.key === "practice"} /> : undefined}
      />
    );
  }
  if (screen.kind === "closed" || screen.kind === "sold-here" || screen.kind === "returned-here")
    return <EndedLoan card={CARD} screen={screen} actions={IDLE_ACTIONS} onCollect={() => {}} />;
  return null;
}
