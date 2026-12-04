/** A choice the app leaves out for a visitor's country (ticket 25). The Worker decides; `server/country.ts` has the rule. */
export const HIDEABLE = ["predictions", "perps"] as const;
export type Hidden = (typeof HIDEABLE)[number];

/** Set by our Worker on the page's `<html>`, so the first paint already leaves the hidden choices out. */
export const HIDE_ATTRIBUTE = "data-hide";

export function parseHidden(text: string | null | undefined): Hidden[] {
  return (text ?? "").split(" ").filter((h): h is Hidden => HIDEABLE.some((known) => known === h));
}

export const hiddenOn = (page: { getAttribute(name: string): string | null } | undefined) =>
  parseHidden(page?.getAttribute(HIDE_ATTRIBUTE));
