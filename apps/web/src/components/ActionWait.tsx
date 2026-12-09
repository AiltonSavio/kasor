"use client";

import type { ReactNode } from "react";
import { CARDS } from "@/lib/routes";
import type { WaitAction } from "./CardWait";
import { CardWait } from "./LazyCardWait";
import { ScreenUnderWait } from "./ScreenUnderWait";
import type { useActionRun } from "./useActionRun";

/** A run's wait over the screen it was pressed on, which is out of reach while the wait is up. */
export function ActionWait({
  action,
  card,
  children,
}: {
  action: ReturnType<typeof useActionRun>;
  card: { address: string; imageUrl?: string; name: string } | null;
  children: ReactNode;
}) {
  return (
    <ScreenUnderWait wait={action.wait ? <RunWait action={action} card={card} /> : null}>
      {children}
    </ScreenUnderWait>
  );
}

function RunWait({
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
