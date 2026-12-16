import type { Network } from "./config";

/** A choice the app leaves out: for a visitor's country (ticket 25; the Worker decides, `server/country.ts` has the rule), or for the whole network. */
export const HIDEABLE = ["perps"] as const;
export type Hidden = (typeof HIDEABLE)[number];

/** Set by our Worker on the page's `<html>`, so the first paint already leaves the hidden choices out. */
export const HIDE_ATTRIBUTE = "data-hide";

export const HIDDEN_ON: Record<Network, readonly Hidden[]> = { devnet: [], mainnet: [] };

export function parseHidden(text: string | null | undefined): Hidden[] {
  return (text ?? "").split(" ").filter((h): h is Hidden => HIDEABLE.some((known) => known === h));
}

/** What the page leaves out: the network's own list and the visitor's country's (`text`, from the Worker). */
export function hiddenFor(network: Network, text?: string | null): Hidden[] {
  return [...new Set([...HIDDEN_ON[network], ...parseHidden(text)])];
}

export const hiddenOn = (network: Network, page: { getAttribute(name: string): string | null } | undefined) =>
  hiddenFor(network, page?.getAttribute(HIDE_ATTRIBUTE));
