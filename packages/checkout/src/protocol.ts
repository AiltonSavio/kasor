/** What Kasor's checkout window and the package say to each other. Kasor's window imports this file too. */

export const MESSAGE_TYPE = "kasor:checkout";

export type Deposit = { mint: string; amount: string; decimals: number };

/** How a checkout ended, as the app is told: sold (the app still collects the deposit), kept, closed, failed. */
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
  deposit?: Deposit;
  error?: string;
};

/** The query the window adds to the return address after a redirect. */
export const RETURN_PARAMS = {
  session: "kasor_session",
  status: "kasor_status",
  amount: "kasor_amount",
  mint: "kasor_deposit_mint",
  units: "kasor_deposit_amount",
  decimals: "kasor_deposit_decimals",
  error: "kasor_error",
  nonce: "kasor_nonce",
} as const;

export type WindowQuery = { session: string; mode: "popup" | "redirect"; nonce: string };

/** The address of Kasor's checkout window for one session. */
export function windowUrl(kasorUrl: string, query: WindowQuery): string {
  const url = new URL("/checkout", kasorUrl);
  url.searchParams.set("session", query.session);
  url.searchParams.set("mode", query.mode);
  url.searchParams.set("nonce", query.nonce);
  return url.toString();
}

const STATUSES: readonly string[] = ["sold", "kept", "closed", "failed"];
export const isStatus = (v: unknown): v is CheckoutStatus => typeof v === "string" && STATUSES.includes(v);

/** The return address with the outcome added, keeping the app's own query. */
export function returnWith(
  returnUrl: string,
  outcome: {
    session: string | null;
    status: CheckoutStatus;
    amount?: string;
    deposit?: Deposit;
    error?: string;
    nonce: string;
  },
): string {
  const url = new URL(returnUrl);
  for (const name of Object.values(RETURN_PARAMS)) url.searchParams.delete(name);
  if (outcome.session) url.searchParams.set(RETURN_PARAMS.session, outcome.session);
  url.searchParams.set(RETURN_PARAMS.status, outcome.status);
  if (outcome.amount) url.searchParams.set(RETURN_PARAMS.amount, outcome.amount);
  if (outcome.deposit) {
    url.searchParams.set(RETURN_PARAMS.mint, outcome.deposit.mint);
    url.searchParams.set(RETURN_PARAMS.units, outcome.deposit.amount);
    url.searchParams.set(RETURN_PARAMS.decimals, String(outcome.deposit.decimals));
  }
  if (outcome.error) url.searchParams.set(RETURN_PARAMS.error, outcome.error.slice(0, 200));
  url.searchParams.set(RETURN_PARAMS.nonce, outcome.nonce);
  return url.toString();
}
