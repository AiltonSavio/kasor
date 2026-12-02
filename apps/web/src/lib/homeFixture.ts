// DEV ONLY: the fixed answers the first screen's `/dev` fixtures give its requests (ticket 122), so its screenshots read nothing
// live.

import type { QuestionPrices } from "./packSplit/types";
import type { Pack } from "./packs";
import type { Market } from "./pm/market";

type CardPage = { items: unknown[]; nextCursor?: string };

/** The markets as the first screen finds them: read, still on their way, or none open. */
export type FixtureMarkets = { state: "loaded"; list: Market[] } | { state: "loading" } | { state: "none" };

export type HomeFixture = {
  packs: Pack[];
  /** What each recorded pack holds, by its code. */
  contents: Record<
    string,
    { cards: CardPage; pulls: CardPage; splitPrices: { questions: QuestionPrices[] } }
  >;
  markets: FixtureMarkets;
};

/** The answer to one request: a body, "pending" for one that never answers, or undefined for what the server serves. */
export function homeFixtureAnswer(
  url: string,
  fixture: HomeFixture,
): { json: unknown } | "pending" | undefined {
  const { pathname, searchParams } = new URL(url, "http://fixture");
  if (pathname === "/api/packs") return { json: { packs: fixture.packs } };
  const packCode = /^\/api\/packs\/([^/]+)$/.exec(pathname)?.[1];
  if (packCode !== undefined) {
    const held = fixture.contents[decodeURIComponent(packCode)];
    const page = searchParams.get("view") === "pulls" ? held?.pulls : held?.cards;
    return { json: page ?? { items: [] } };
  }
  if (pathname === "/api/split/prices") {
    const held = fixture.contents[searchParams.get("machine") ?? ""];
    return { json: held?.splitPrices ?? { questions: [] } };
  }
  if (pathname === "/api/split/list") return { json: { splits: [] } };
  if (pathname === "/api/pm/markets") {
    const { markets } = fixture;
    if (markets.state === "loading") return "pending";
    return { json: { markets: markets.state === "loaded" ? markets.list : [] } };
  }
  return undefined;
}
