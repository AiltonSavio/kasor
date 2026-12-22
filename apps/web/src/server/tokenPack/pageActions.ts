import { networkHides } from "@/lib/hidden";
import { LENDING_OFFERED } from "@/lib/siteOffers";
import type { CreatorActions } from "@/lib/tokenPack/community";
import { supportsTokenSplit } from "@/lib/tokenPack/community";

/** What a page's owner switched on. Pack Split has no switch: every token page has it. */
export function pageActions(
  choices: CreatorActions | undefined,
  available: { lending: boolean },
): Omit<CreatorActions, "split"> {
  const borrow = available.lending && choices?.borrow === true;
  return {
    borrow,
    ripAgain: borrow && choices?.ripAgain === true,
  };
}

// The sandbox Attestor also serves standalone judging journeys. Its key never enables token-page lending.
export const tokenPageAvailability = (
  network: import("@/lib/config").Network,
  lending = LENDING_OFFERED,
) => ({
  split: supportsTokenSplit(network),
  lending: lending && !networkHides(network, "borrow"),
});
