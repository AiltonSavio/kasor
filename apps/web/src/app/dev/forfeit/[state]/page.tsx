"use client";

import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { TokenPaySheet } from "@/components/TokenPaySheet";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import type { SheetState } from "@/lib/tokenPay";
import { forfeitWorld } from "../../../../../test/fixtures/loan-worlds";
import { STATES as TOKEN_PAY } from "../../../../../test/fixtures/token-pay";
import { FixtureLoan } from "../../FixtureLoan";

/** The token sheet opened from Repay, on this fixture's $30.30 debt with $18.10 held. */
function repaySheet(state: string) {
  const step = /^repay-token-(list|quote)$/.exec(state)?.[1];
  const sheet = step ? (TOKEN_PAY[step] as SheetState) : undefined;
  if (!sheet || !("report" in sheet)) return null;
  const onLoan = {
    ...sheet,
    report: {
      ...sheet.report,
      due: "30300000",
      short: "12200000",
      gap: "$12.20",
      dueLocal: "$30.30",
      heldLocal: "$18.10",
    },
  } as SheetState;
  return (
    <TokenPaySheet
      open
      purpose="loan"
      state={onLoan}
      onPick={() => {}}
      onBack={() => {}}
      onSwap={() => {}}
      onRetry={() => {}}
      onClose={() => {}}
    />
  );
}

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const { state } = use(params);
  if (process.env.NODE_ENV === "production") notFound();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("unpinned"))
      document.documentElement.setAttribute("data-unpinned", "");
  }, []);
  if (!mounted) return null;
  const world = forfeitWorld(state, Date.now());
  if (!world || (world.trade && networkHides(NETWORK, "perps"))) notFound();
  return (
    <>
      {repaySheet(state)}
      <FixtureLoan world={world} />
    </>
  );
}
