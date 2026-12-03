"use client";

import { useState } from "react";
import { type LoanActions, OpenLoan } from "@/components/LoanLayout";
import { EndedLoan } from "@/components/LoanView";
import { LoanPortsProvider, useOpenLoan } from "@/components/useOpenLoan";
import type { Receipt } from "@/lib/receipts";
import { CARD, type LoanWorld, PLAYER, worldPorts } from "../../../test/fixtures/loan-worlds";

const nothing = () => {};
const IDLE: LoanActions = {
  locked: false,
  repay: nothing,
  openSale: nothing,
  claimWinnings: nothing,
  takeWinnings: nothing,
  closeTrade: nothing,
  claimed: nothing,
};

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
  if (screen.kind === "open") return <OpenLoan screen={screen} actions={IDLE} receipt={receipt} />;
  if (screen.kind === "closed" || screen.kind === "sold-here" || screen.kind === "returned-here")
    return <EndedLoan card={CARD} screen={screen} actions={IDLE} onCollect={nothing} />;
  return null;
}
