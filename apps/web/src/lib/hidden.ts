/** A choice the app leaves out for a visitor's country (ticket 25). The Worker decides; `server/country.ts` has the rule. */
export type Hidden = "predictions";

/** Set by our Worker on the page's `<html>`, so the first paint already leaves the hidden choices out. */
export const HIDE_ATTRIBUTE = "data-hide";

export function parseHidden(text: string | null | undefined): Hidden[] {
  return (text ?? "").split(" ").filter((h): h is Hidden => h === "predictions");
}

export const hiddenOn = (page: { getAttribute(name: string): string | null } | undefined) =>
  parseHidden(page?.getAttribute(HIDE_ATTRIBUTE));
