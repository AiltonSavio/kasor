import type { Network } from "./config";

/**
 * Whether Kasor offers new Loans: off while the site is token-first, so no page offers Borrow, Rip again or a trade.
 * The Terms read this switch; a token page's public answer has its owner's switches off (`actionsOff`). An open Loan from before
 * stays reachable whatever it says.
 */
export const LENDING_OFFERED = false;

export type Offered = { lending: boolean; perps: boolean };

/** What the site offers on a network: a Phoenix trade only on mainnet, and only with a Loan to pay for it. */
export const offeredOn = (network: Network, lending: boolean = LENDING_OFFERED): Offered => ({
  lending,
  perps: lending && network === "mainnet",
});
