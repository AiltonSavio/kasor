// DEV ONLY: the fixed answers the first screen's `/dev` fixtures give its requests (ticket 122), so its screenshots read nothing
// live.

import type { QuestionPrices } from "./packSplit/types";
import type { Pack } from "./packs";
import type { Market } from "./pm/market";

type CardPage = { items: unknown[]; nextCursor?: string };

/** The markets as the first screen finds them: read, still on their way, none open, or the read failing. */
export type FixtureMarkets =
  | { state: "loaded"; list: Market[] }
  | { state: "loading" }
  | { state: "none" }
  | { state: "error" };

export type HomeFixture = {
  packs: Pack[];
  /** What each recorded pack holds, by its code. */
  contents: Record<
    string,
    { cards: CardPage; pulls: CardPage; splitPrices: { questions: QuestionPrices[] } }
  >;
  markets: FixtureMarkets;
};

/** A body (with its status when not 200), or "pending" for a request that never answers. */
export type FixtureAnswer = { json: unknown; status?: number } | "pending";

/** A wallet's reads on chain: no SOL, and no token account (so no USDC and nothing to collect). */
function rpcAnswer(body: string | undefined): FixtureAnswer | undefined {
  let call: { jsonrpc?: unknown; id?: unknown; method?: unknown };
  try {
    call = JSON.parse(body ?? "");
  } catch {
    return undefined;
  }
  const value = call.method === "getBalance" ? 0 : call.method === "getAccountInfo" ? null : undefined;
  if (call.jsonrpc === undefined || value === undefined) return undefined;
  return { json: { jsonrpc: "2.0", id: call.id, result: { context: { slot: 1 }, value } } };
}

/** The answer to one request, or undefined for what the server serves (the app's own files and pages). */
export function homeFixtureAnswer(
  url: string,
  fixture: HomeFixture,
  body?: string,
): FixtureAnswer | undefined {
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
    if (markets.state === "error") return { json: { error: "unavailable" }, status: 503 };
    return { json: { markets: markets.state === "loaded" ? markets.list : [] } };
  }
  if (pathname === "/api/purchases") {
    const json = {
      network: searchParams.get("network"),
      wallet: searchParams.get("wallet"),
      seq: 0,
      purchases: [],
    };
    return { json };
  }
  return rpcAnswer(body);
}

/** Puts `answer` in front of the page's `fetch` until the returned function takes it away; what it leaves goes to the network. */
export function answerFetch(
  answer: (url: string, body: string | undefined) => FixtureAnswer | undefined,
): () => void {
  const real = window.fetch;
  window.fetch = (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const found = answer(url, typeof init?.body === "string" ? init.body : undefined);
    if (found === undefined) return real.call(window, input, init);
    if (found === "pending") return new Promise<Response>(() => {});
    return Promise.resolve(Response.json(found.json, { status: found.status ?? 200 }));
  };
  return () => {
    window.fetch = real;
  };
}
