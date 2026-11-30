"use client";

import { quickBets } from "@/lib/pm/bets";
import { Button } from "./Button";

/** The $5, $10 and $15 buttons of the Predictions amount: each sets its amount, and is off when the amount is outside what is allowed. */
export function QuickBets({
  range,
  amount,
  busy,
  onPick,
}: {
  range: { min: bigint; max: bigint } | undefined;
  amount: bigint | undefined;
  busy: boolean;
  onPick: (amount: bigint) => void;
}) {
  return (
    <div className="quick-picks quick-bets">
      {quickBets(range, amount).map((q) => (
        <Button
          key={q.label}
          size="chip"
          className="quick-pick"
          aria-pressed={q.selected}
          selected={q.selected}
          disabled={busy || q.disabled}
          onClick={() => onPick(q.amount)}
        >
          {q.label}
        </Button>
      ))}
    </div>
  );
}
