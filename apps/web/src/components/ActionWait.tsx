"use client";

import { CARDS } from "@/lib/routes";
import type { WaitAction } from "./CardWait";
import { CardWait } from "./LazyCardWait";
import type { useActionRun } from "./useActionRun";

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
        ? [checkCards, { label: "Back", onClick: action.dismiss, link: true }]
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
