import { type CheckoutStatus, MESSAGE_TYPE, returnWith, type WindowMessage } from "@kasor/checkout";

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

/**
 * Hands the outcome to the app and leaves. `returnUrl` is the session's, which the app registered; with none (the session
 * could not open) a popup still tells its opener, and a redirected page only goes back, never to an address not checked.
 */
export function tellApp(
  ctx: WindowContext,
  outcome: { session: string | null; status: CheckoutStatus; amount?: string; error?: string },
  returnUrl: string | undefined,
  unchecked?: string,
): void {
  if (ctx.mode === "popup" && window.opener) {
    const origin = originOf(returnUrl ?? unchecked);
    const message: WindowMessage = { type: MESSAGE_TYPE, nonce: ctx.nonce, event: "ended", ...outcome };
    if (origin) window.opener.postMessage(message, origin);
    window.close();
    return;
  }
  if (returnUrl) window.location.assign(returnWith(returnUrl, { ...outcome, nonce: ctx.nonce }));
  else window.history.back();
}
