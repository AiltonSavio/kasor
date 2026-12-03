import type { AnyVenue, Venue, VenueKey } from "../venue";
import { phoenix } from "./phoenix";
import { pm } from "./pm";
import { practice } from "./practice";
import { predict } from "./predict";

/** A Loan with no Position this browser remembers: the Player's wallet may still hold some. */
export const none: Venue<"none", Record<string, never>, Record<string, never>> = {
  key: "none",
  recall: () => ({}),
  start: () => ({}),
  looks: {},
  absorb: (stored, facts) => ({ stored, facts }),
  due: () => ({}),
  show: (_stored, _facts, ctx) => ({
    walletPositionsOf: ctx.isPlayer && ctx.viewer ? ctx.viewer : undefined,
  }),
  offers: () => [],
};

/** Asked in this order; the first that recalls a Position wins. `none` recalls every Loan. */
export const VENUES: readonly AnyVenue[] = [pm, phoenix, practice, predict, none];

const BY_KEY = Object.fromEntries(VENUES.map((v) => [v.key, v])) as Record<VenueKey, AnyVenue>;

export const venueOf = (key: VenueKey): AnyVenue => BY_KEY[key];

export { PLACING_READ } from "./predict";
