import type { FixtureAnswer } from "@/app/dev/fixtureFetch";
import type { PublicSessionView } from "@/lib/checkout/session";
import type { Pack } from "@/lib/packs";
import type { PackStuck } from "@/lib/packWait";
import type { Layout } from "@/lib/tokenPack/community";
import home from "../../../../../test/fixtures/home/packs.json";
import { BEN, studioDesign } from "../../creator-fixtures";
import { tokenLayoutAnswer } from "./fixtureReads";

/** The checkout a held-payment screen carries in its address (`?session=`), as a token's page does. */
export const SHELF_SESSION = "feedface".repeat(4);
/** The Pack's payment and its refund, as other fixtures sign them. */
const PAYMENT = "5UJFX1VSSLjxeSSTcEZdnuRgDY8S9BJa6eLRbFZ6oaZ8mMvMbTPA7G6m7M3f1s8S66D4he39WQa8SSGsvibdcV72";
const REFUND = "5UfgJ5vVZxUxefDGqzqkVLHzHxVTyGH9StYVm7sYeVf6uZrgzVY9DZnqMKbqApmqF3DHTSpT4bQtwSeHNkZr3WWo";
const HOUR = 3_600_000;
const CATALOGUE = home.packs as Pack[];
/** Short of the $250 Pack by $156.95, with every cheaper Pack of `SHORT_PAGE` in reach. */
const SHORT = 93_050_000n;
/** Bonk's page with its $250 Pack and four under Ben's $93.05: two at $25, two at $50. */
const SHORT_PAGE = ["pokemon_25", "onepiece_50", "eibasketball_25", "pokemon_250", "eifootball_50"];
/** Enough for every Pack on the page, so only the held payment decides what Rip does. */
const PLENTY = 500_000_000n;
/** A $25 Pack the live list no longer sells. */
export const GONE = "eibaseball_25";

/** One screen of Bonk's page with Ben's wallet connected (`creator-fixtures`' `Connected`). */
export type ShelfWorld = {
  layout: Layout;
  /** Ben's USDC, in base units. */
  usdc: bigint;
  /** The live Pack list. */
  catalogue: Pack[];
  /** The codes the page sells, when not the layout fixtures' six. */
  offered?: string[];
  /** Ben's checkout as the server reads it at `now`. */
  session?: (now: number) => PublicSessionView;
  /** The page's clock runs on past the shelf's wait for the paid Pack, so the wait gives up and offers Check Pack. */
  outwaits?: boolean;
};

/** Ben paid `usd` for `code` through Bonk's page, and no Card has come of it yet. */
const paid = (code: string, usd: number, stuck?: PackStuck): PublicSessionView => ({
  kind: "public",
  id: SHELF_SESSION,
  state: "paid",
  destination: studioDesign.draft.mint,
  wallet: BEN,
  source: "page",
  packs: [code],
  pack: { code, price: String(usd * 1_000_000), signature: PAYMENT },
  ...(stuck && { stuck }),
});

export const SHELF_WORLDS = {
  "token-shelf-gallery-short": { layout: "Gallery", usdc: SHORT, catalogue: CATALOGUE, offered: SHORT_PAGE },
  "token-shelf-compare-short": { layout: "Compare", usdc: SHORT, catalogue: CATALOGUE, offered: SHORT_PAGE },
  "token-shelf-gallery-check": {
    layout: "Gallery",
    usdc: PLENTY,
    catalogue: CATALOGUE.filter((pack) => pack.code !== GONE),
    session: () => paid(GONE, 25),
    outwaits: true,
  },
  "token-shelf-default-check": {
    layout: "Default",
    usdc: PLENTY,
    catalogue: CATALOGUE,
    session: () => paid("pokemon_25", 25),
    outwaits: true,
  },
  "token-shelf-compare-not-opened": {
    layout: "Compare",
    usdc: PLENTY,
    catalogue: CATALOGUE,
    session: (now) =>
      paid("pokemon_25", 25, { kind: "not-opened", tryUntil: now - HOUR, refundBy: now + 47 * HOUR }),
  },
  "token-shelf-default-refunded": {
    layout: "Default",
    usdc: PLENTY,
    catalogue: CATALOGUE,
    session: () => paid("pokemon_25", 25, { kind: "refunded", refund: REFUND }),
  },
} satisfies Record<string, ShelfWorld>;

/** What a shelf screen's reads answer: Ben's checkout, Bonk's page and Packs; no read of the chain ever answers. */
export function shelfAnswer(
  world: ShelfWorld,
  url: string,
  body: string | undefined,
  now: number,
): FixtureAnswer | undefined {
  // Ben's seeded balance stays: the chain's read of his USDC account would say he holds none.
  if (body?.includes('"jsonrpc"')) return "pending";
  const { pathname } = new URL(url, "http://fixture");
  if (world.session && pathname === `/api/checkout/sessions/${SHELF_SESSION}`)
    return { json: { session: world.session(now) } };
  return tokenLayoutAnswer(world.layout, url, world.catalogue, world.offered);
}
