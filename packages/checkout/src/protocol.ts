/** What Kasor's checkout window and the package say to each other. Kasor's window imports this file too. */

export const MESSAGE_TYPE = "kasor:checkout";

/** How a checkout ended, as the app is told: sold (the Card was sold, USDC is in the Player's wallet), kept, closed, failed. */
export type CheckoutStatus = "sold" | "kept" | "closed" | "failed";

/**
 * Posted by the window to the page that opened it: `opened` once it has a session (so a closed window still names it),
 * `ended` with the outcome. A hint only: the app's server reads the session with its key before it believes it.
 */
export type WindowMessage = {
  type: typeof MESSAGE_TYPE;
  nonce: string;
  event: "opened" | "ended";
  session: string | null;
  status?: CheckoutStatus;
  /** The sale's USDC in base units (6 decimals), when sold. */
  amount?: string;
  error?: string;
};

/** The query the window adds to the return address after a redirect. */
export const RETURN_PARAMS = {
  session: "kasor_session",
  status: "kasor_status",
  amount: "kasor_amount",
  error: "kasor_error",
  nonce: "kasor_nonce",
} as const;

export type WindowQuery = {
  mode: "popup" | "redirect";
  nonce: string;
} & ({ session: string } | { app: string; returnUrl: string; reference?: string });

/** The address of Kasor's checkout window for one checkout. */
export function windowUrl(kasorUrl: string, query: WindowQuery): string {
  const url = new URL("/checkout", kasorUrl);
  if ("session" in query) url.searchParams.set("session", query.session);
  else {
    url.searchParams.set("app", query.app);
    url.searchParams.set("return", query.returnUrl);
    if (query.reference !== undefined) url.searchParams.set("ref", query.reference);
  }
  url.searchParams.set("mode", query.mode);
  url.searchParams.set("nonce", query.nonce);
  return url.toString();
}

const STATUSES: readonly string[] = ["sold", "kept", "closed", "failed"];
export const isStatus = (v: unknown): v is CheckoutStatus => typeof v === "string" && STATUSES.includes(v);

/** The return address with the outcome added, keeping the app's own query. */
export function returnWith(
  returnUrl: string,
  outcome: { session: string | null; status: CheckoutStatus; amount?: string; error?: string; nonce: string },
): string {
  const url = new URL(returnUrl);
  if (outcome.session) url.searchParams.set(RETURN_PARAMS.session, outcome.session);
  url.searchParams.set(RETURN_PARAMS.status, outcome.status);
  if (outcome.amount) url.searchParams.set(RETURN_PARAMS.amount, outcome.amount);
  if (outcome.error) url.searchParams.set(RETURN_PARAMS.error, outcome.error.slice(0, 200));
  url.searchParams.set(RETURN_PARAMS.nonce, outcome.nonce);
  return url.toString();
}
