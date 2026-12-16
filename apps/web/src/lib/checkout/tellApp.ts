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

/** The package assigns a fresh nonce to each visit. The tab keeps it across a reload. */
function eventKey(ctx: WindowContext, session: string | null, event: "opened" | "ended") {
  return `kasor:checkout:${ctx.mode}:${ctx.nonce}:${session}:${event}`;
}
export function alreadyReturned(ctx: WindowContext, session: string) {
  try {
    return ctx.mode === "redirect" && !!window.sessionStorage.getItem(eventKey(ctx, session, "ended"));
  } catch {
    return false;
  }
}
function once(ctx: WindowContext, session: string | null, event: "opened" | "ended", send: () => void) {
  const key = eventKey(ctx, session, event);
  try {
    if (window.sessionStorage.getItem(key)) return;
  } catch {}
  send();
  try {
    window.sessionStorage.setItem(key, "1");
  } catch {}
}

/** Tells the opening page the session this window holds, so a window closed early still names it. */
export function announceOpened(ctx: WindowContext, session: string, returnUrl: string): void {
  const origin = originOf(returnUrl);
  if (ctx.mode !== "popup" || !window.opener || !origin) return;
  const message: WindowMessage = { type: MESSAGE_TYPE, nonce: ctx.nonce, event: "opened", session };
  once(ctx, session, "opened", () => window.opener.postMessage(message, origin));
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
    if (origin) once(ctx, outcome.session, "ended", () => window.opener.postMessage(message, origin));
    window.close();
    return;
  }
  if (!returnUrl) {
    window.history.back();
    return;
  }
  once(ctx, outcome.session, "ended", () =>
    window.location.assign(returnWith(returnUrl, { ...outcome, nonce: ctx.nonce })),
  );
}
