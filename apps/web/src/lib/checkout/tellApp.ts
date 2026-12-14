import { type CheckoutStatus, MESSAGE_TYPE, returnWith, type WindowMessage } from "@kasor/checkout";
import type { Deposit, WindowSession } from "./session";
import { depositOf } from "./swapMode";

/** How this window was opened, from its address: the package's popup or a phone's redirect, and the package's nonce. */
export type WindowContext = { mode: "popup" | "redirect"; nonce: string };

const originOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).origin : undefined;
  } catch {
    return undefined;
  }
};

/** Tells the opening page the session this window holds, so a window closed early still names it. */
export function announceOpened(ctx: WindowContext, session: string, returnUrl: string): void {
  const origin = originOf(returnUrl);
  if (ctx.mode !== "popup" || !window.opener || !origin) return;
  const message: WindowMessage = { type: MESSAGE_TYPE, nonce: ctx.nonce, event: "opened", session };
  window.opener.postMessage(message, origin);
}

export type Outcome = {
  session: string | null;
  status: CheckoutStatus;
  amount?: string;
  deposit?: Deposit;
  error?: string;
};

/** What the app is told as the window closes, by × or by its last button: how the session ended, else closed. */
export function outcomeOf(session: WindowSession | undefined, failed?: string): Outcome {
  if (!session)
    return failed ? { session: null, status: "failed", error: failed } : { session: null, status: "closed" };
  if (session.state === "sold")
    return { session: session.id, status: "sold", amount: session.sale?.amount, deposit: depositOf(session) };
  if (session.state === "kept") return { session: session.id, status: "kept" };
  return { session: session.id, status: "closed" };
}

/**
 * Hands the outcome to the app and leaves. `returnUrl` is the session's, which the app registered. With none (the
 * session never opened) a popup closes without a word to its opener, which reports it closed, and a redirected page
 * goes back: never to an address Kasor has not checked.
 */
export function tellApp(ctx: WindowContext, outcome: Outcome, returnUrl: string | undefined): void {
  if (ctx.mode === "popup" && window.opener) {
    const origin = originOf(returnUrl);
    const message: WindowMessage = { type: MESSAGE_TYPE, nonce: ctx.nonce, event: "ended", ...outcome };
    if (origin) window.opener.postMessage(message, origin);
    window.close();
    return;
  }
  if (returnUrl) window.location.assign(returnWith(returnUrl, { ...outcome, nonce: ctx.nonce }));
  else window.history.back();
}
