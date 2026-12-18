// A stand-in for CoinGecko's API that answers from ticket 110's recordings (2026-12-02): the on-chain shapes were recorded
// from GeckoTerminal's public API, which CoinGecko's `/onchain` endpoints serve under another path. It records every
// address asked and the headers sent, and can refuse one plan's key the ways CoinGecko does.

import coinsList from "../fixtures/coingecko/coins-list-platforms.json";
import memeMarkets from "../fixtures/coingecko/coins-markets-solana-meme.json";
import searchBonk from "../fixtures/coingecko/geckoterminal-search-pools-bonk.json";
import searchPopcat from "../fixtures/coingecko/geckoterminal-search-pools-popcat.json";
import infoBrs from "../fixtures/coingecko/geckoterminal-token-info-brs.json";
import infoMihao from "../fixtures/coingecko/geckoterminal-token-info-mihao.json";
import infoNone from "../fixtures/coingecko/geckoterminal-token-info-none.json";
import infoSol from "../fixtures/coingecko/geckoterminal-token-info-sol.json";
import infoTroll from "../fixtures/coingecko/geckoterminal-token-info-troll.json";
import infoUsdc from "../fixtures/coingecko/geckoterminal-token-info-usdc.json";
import infoXora from "../fixtures/coingecko/geckoterminal-token-info-xora.json";
import poolsBrs from "../fixtures/coingecko/geckoterminal-token-pools-brs.json";
import poolsMihao from "../fixtures/coingecko/geckoterminal-token-pools-mihao.json";
import poolsNone from "../fixtures/coingecko/geckoterminal-token-pools-none.json";
import poolsTroll from "../fixtures/coingecko/geckoterminal-token-pools-troll.json";
import poolsXora from "../fixtures/coingecko/geckoterminal-token-pools-xora.json";
import multi from "../fixtures/coingecko/geckoterminal-tokens-multi.json";
import multiBrs from "../fixtures/coingecko/geckoterminal-tokens-multi-brs.json";
import rateLimited from "../fixtures/coingecko/keyless-429.json";
import refused from "../fixtures/coingecko/keyless-onchain-refused.json";
import simplePrice from "../fixtures/coingecko/keyless-simple-price.json";

export const MINTS = {
  sol: "So11111111111111111111111111111111111111112",
  usdc: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  mihao: "4CxjZyMNoF1p6eXHXHv1TWpS2X47CuUmLwtGe18spump",
  troll: "5UUH9RTDiSpq6HKS6bp4NdU9PNJpXRXuiw6ShBTBhgH2",
  xora: "BPNCGPfnMTSArNr6crkfCZCz2VtSq3dJeCtDqLoxpump",
  unknown: "6Mv4hEyudmHQNSsPwAsgKd2amDwumto6GMjE1iWpgQX8",
  /** Recorded 2026-12-18: ten wallets hold 99% of it, 166 wallets in all, trust score 36; its top pool holds $608 and its largest $9,085. */
  brs: "BRSxQRUaGswjLs7ewcH7uXj3r7SgmfKSSLLXyCKHZtUo",
} as const;

const INFO: Record<string, unknown> = {
  [MINTS.sol]: infoSol.body,
  [MINTS.usdc]: infoUsdc.body,
  [MINTS.mihao]: infoMihao.body,
  [MINTS.troll]: infoTroll.body,
  [MINTS.xora]: infoXora.body,
  [MINTS.brs]: infoBrs.body,
};

const POOLS: Record<string, unknown> = {
  [MINTS.mihao]: poolsMihao.body,
  [MINTS.troll]: poolsTroll.body,
  [MINTS.xora]: poolsXora.body,
  [MINTS.brs]: poolsBrs.body,
};

type Listed = {
  id: string;
  attributes: { address: string };
  relationships: { top_pools: { data: { id: string }[] } };
};
const TOKENS: Listed[] = [...multi.body.data, ...multiBrs.body.data];
const TOP_POOLS: { id: string }[] = [...multi.body.included, ...multiBrs.body.included];

export type Refusal = "refused" | "rate-limited" | "down";
const PLAN_OF: Record<string, "pro" | "demo"> = {
  "pro-api.coingecko.com": "pro",
  "api.coingecko.com": "demo",
};

const json = (body: unknown, status = 200) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function answer(url: URL): Response {
  const path = url.pathname.replace(/^\/api\/v3/, "");
  const many = /^\/onchain\/networks\/solana\/tokens\/multi\/(.+)$/.exec(path);
  if (many?.[1]) {
    const asked = new Set(many[1].split(","));
    const data = TOKENS.filter((t) => asked.has(t.attributes.address));
    if (url.searchParams.get("include") !== "top_pools") return json({ data });
    const pools = new Set(data.flatMap((t) => t.relationships.top_pools.data.map((p) => p.id)));
    return json({ data, included: TOP_POOLS.filter((p) => pools.has(p.id)) });
  }
  const info = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/info$/.exec(path);
  if (info?.[1]) {
    const body = INFO[info[1]];
    return body ? json(body) : json(infoNone.body, 404);
  }
  const pools = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/pools$/.exec(path);
  if (pools?.[1]) {
    const body = POOLS[pools[1]];
    return body ? json(body) : json(poolsNone.body, 404);
  }
  if (path === "/onchain/search/pools") {
    const recorded: Record<string, unknown> = { bonk: searchBonk.body, popcat: searchPopcat.body };
    return json(recorded[url.searchParams.get("query") ?? ""] ?? { data: [], included: [] });
  }
  if (path === "/simple/price" && url.searchParams.get("ids") === "usd-coin") {
    const usdc = simplePrice.body["usd-coin"] as Record<string, number>;
    const wanted = (url.searchParams.get("vs_currencies") ?? "").split(",");
    return json({ "usd-coin": Object.fromEntries(wanted.filter((c) => c in usdc).map((c) => [c, usdc[c]])) });
  }
  if (path === "/coins/markets" && url.searchParams.get("category") === "solana-meme-coins") {
    const count = Number(url.searchParams.get("per_page") ?? 100);
    return json(memeMarkets.body.slice(0, count));
  }
  if (path === "/coins/list" && url.searchParams.get("include_platform") === "true")
    return json(coinsList.body);
  return json({ error: "not recorded" }, 500);
}

export function coinGeckoFake(refusals: Partial<Record<"pro" | "demo", Refusal>> = {}) {
  const asked: string[] = [];
  const headers: Record<string, string>[] = [];
  let refusing = { ...refusals };
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    asked.push(url.toString());
    headers.push(Object.fromEntries(new Headers(init?.headers).entries()));
    const refusal = refusing[PLAN_OF[url.host] ?? "pro"];
    if (refusal === "down") throw new TypeError("fetch failed");
    if (refusal === "refused") return json(refused.body, 401);
    if (refusal === "rate-limited") return json(rateLimited.body, 429);
    return answer(url);
  }) as typeof globalThis.fetch;
  return {
    fetch,
    asked,
    headers,
    answerAgain() {
      refusing = {};
    },
  };
}
