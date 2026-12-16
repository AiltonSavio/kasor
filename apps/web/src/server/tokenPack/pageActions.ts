import { networkHides } from "@/lib/hidden";
import { LENDING_OFFERED } from "@/lib/siteOffers";
import type { CreatorActions } from "@/lib/tokenPack/community";
import { supportsTokenSplit } from "@/lib/tokenPack/community";

export function pageActions(
  choices: CreatorActions | undefined,
  available: { split: boolean; lending: boolean },
): CreatorActions {
  const borrow = available.lending && choices?.borrow === true;
  return {
    split: available.split && choices?.split === true,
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
