import type { FixtureAnswer } from "@/app/dev/fixtureFetch";
import type { Pack } from "@/lib/packs";
import type { Layout } from "@/lib/tokenPack/community";
import home from "../../../../../test/fixtures/home/packs.json";
import { tokenLayoutAnswer } from "./fixtureReads";

const CATALOGUE = home.packs as Pack[];
/** Short of the $250 Pack by $156.95, with every cheaper Pack of `SHORT_PAGE` in reach. */
const SHORT = 93_050_000n;
/** Bonk's page with its $250 Pack and four under Ben's $93.05: two at $25, two at $50. */
const SHORT_PAGE = ["pokemon_25", "onepiece_50", "eibasketball_25", "pokemon_250", "eifootball_50"];

/** One screen of Bonk's page with Ben's wallet connected (`creator-fixtures`' `Connected`). */
export type ShelfWorld = {
  layout: Layout;
  /** Ben's USDC, in base units. */
  usdc: bigint;
  /** The live Pack list. */
  catalogue: Pack[];
  /** The codes the page sells, when not the layout fixtures' six. */
  offered?: string[];
};

export const SHELF_WORLDS = {
  "token-shelf-gallery-short": { layout: "Gallery", usdc: SHORT, catalogue: CATALOGUE, offered: SHORT_PAGE },
  "token-shelf-compare-short": { layout: "Compare", usdc: SHORT, catalogue: CATALOGUE, offered: SHORT_PAGE },
} satisfies Record<string, ShelfWorld>;

/** What a shelf screen's reads answer: Bonk's page and Packs; no read of the chain ever answers. */
export function shelfAnswer(
  world: ShelfWorld,
  url: string,
  body: string | undefined,
): FixtureAnswer | undefined {
  // Ben's seeded balance stays: the chain's read of his USDC account would say he holds none.
  if (body?.includes('"jsonrpc"')) return "pending";
  return tokenLayoutAnswer(world.layout, url, world.catalogue, world.offered);
}
