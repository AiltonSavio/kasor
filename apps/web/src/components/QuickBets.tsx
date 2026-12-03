"use client";

import { quickBets } from "@/lib/pm/bets";
import { Button } from "./Button";

export function QuickBets({
  range,
  amount,
  busy,
  onPick,
  max = true,
}: {
  range: { min: bigint; max: bigint } | undefined;
  amount: bigint | undefined;
  busy: boolean;
  onPick: (amount: bigint) => void;
  max?: boolean;
}) {
  const shown = quickBets(range, amount).filter((q) => max || q.label !== "Max");
  return (
    <div className="quick-picks quick-bets">
      {shown.map((q) => (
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
