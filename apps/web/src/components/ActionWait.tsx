"use client";

import { CARDS } from "@/lib/routes";
import { CardWait, type WaitAction } from "./CardWait";
import type { useActionRun } from "./useActionRun";

/**
 * The wait of Sell, Repay, Give up and Collect: the Card under the spotlight, the run's real steps, then the result. A result
 * waits a moment for the receipt, or See your receipt goes at once; a failure stays here with one sentence and Try again.
 */
export function ActionWait({
  action,
  card,
}: {
  action: ReturnType<typeof useActionRun>;
  card: { address: string; imageUrl?: string; name: string } | null;
}) {
  const { wait } = action;
  if (!wait) return null;
  const checkCards = card
    ? { label: "Check Your Cards", href: CARDS }
    : { label: "Back to Your Cards", onClick: action.dismiss };
  const actions: WaitAction[] =
    wait.state.phase === "done"
      ? [{ label: "See your receipt", onClick: action.proceed }]
      : wait.state.phase === "failed" && wait.state.unsure
        ? [
            // it may have gone through: the Player looks before anything is sent again
            checkCards,
            { label: "Back", onClick: action.dismiss, link: true },
          ]
        : wait.state.phase === "failed"
          ? [
              ...(wait.retry ? [{ label: "Try again", onClick: action.retry }] : []),
              wait.state.payoutUnread
                ? { ...checkCards, link: true }
                : { label: "Back", onClick: action.dismiss, link: wait.retry },
            ]
          : [];
  return (
    <CardWait
      state={wait.state}
      amount={wait.amount}
      walletName={wait.walletName}
      card={card}
      actions={actions}
      onLeave={action.leave}
    />
  );
}
