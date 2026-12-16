import type { AnyVenue, Venue, VenueKey } from "../venue";
import { phoenix } from "./phoenix";
import { practice } from "./practice";

/** A Loan without a stored trade. */
export const none: Venue<"none", Record<string, never>, Record<string, never>> = {
  key: "none",
  recall: () => ({}),
  start: () => ({}),
  looks: {},
  absorb: (stored, facts) => ({ stored, facts }),
  due: () => ({}),
  show: () => ({}),
  offers: () => [],
};

/** Asked in this order; the first that recalls a Position wins. `none` recalls every Loan. */
export const VENUES: readonly AnyVenue[] = [phoenix, practice, none];

const BY_KEY = Object.fromEntries(VENUES.map((v) => [v.key, v])) as Record<VenueKey, AnyVenue>;

export const venueOf = (key: VenueKey): AnyVenue => BY_KEY[key];
