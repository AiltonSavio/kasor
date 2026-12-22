import { renderToStaticMarkup as render } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/games/board/route";
import Fixture from "@/app/dev/board/[state]/page";
import { fixtureStandsFor } from "@/app/dev/devScreens";
import Page from "@/app/leaderboard/page";
import { BoardResult, Standings } from "@/components/tokens/Board";
import { boardRead } from "@/lib/data/board";
import { newDataClient } from "@/lib/data/client";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { board, weekOf } from "@/lib/games/board";
import { tabOf } from "@/lib/navigation";
import { bonk, monday, room, wif } from "./helpers/board";
import { withData } from "./helpers/dataRoot";

const config = vi.hoisted(() => ({ network: "devnet" }));
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  get NETWORK() {
    return config.network;
  },
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
afterEach(() => {
  config.network = "devnet";
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const fixture = async (state: string) => render(await Fixture({ params: Promise.resolve({ state }) }));
it("returns 404 and hides both views outside devnet", async () => {
  config.network = "mainnet";
  expect((await GET()).status).toBe(404);
  expect(() => Page()).toThrow("404");
  await expect(fixture("empty")).rejects.toThrow("404");
  expect(render(<Standings />)).toBe("");
  expect(
    render(
      <BoardResult now={monday} delta={{ ...weekOf(monday), state: "zero", reason: "failed", rows: [] }} />,
    ),
  ).toBe("");
});
it("serves the current empty week without a file and shares one cached read", async () => {
  vi.stubEnv("BOARD_DB_FILE", undefined);
  vi.useFakeTimers();
  vi.setSystemTime(monday);
  const fetch = vi.fn(GET);
  vi.stubGlobal("fetch", fetch);
  const client = newDataClient();
  const data = await client.fetchQuery(boardRead());
  expect(data).toMatchObject({
    start: monday,
    end: monday + 604800000,
    network: "devnet",
    pending: 0,
    rows: [],
    coverage: { mystery: true, battle: false, split: true },
  });
  await client.fetchQuery(boardRead());
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/api/games/board");
  client.clear();
});
it("shows UTC bounds, time left, tied ranks, distinct mints in Tokens", async () => {
  const html = await fixture("tie");
  for (const text of ["UTC", "21 Dec", "28 Dec", "left", bonk, wif, "#3", "Insured value", "Devnet"])
    expect(html).toContain(text);
  expect(html).not.toContain("not counted yet");
  expect(html.match(/#1/g)).toHaveLength(2);
  expect(tabOf("/leaderboard")).toBe("tokens");
  expect(fixtureStandsFor("/dev/board/tie")).toBe("/leaderboard");
});
it("distinguishes an empty week from pending evidence", async () => {
  expect(await fixture("empty")).toContain("No games scored this week");
  expect(await fixture("pending")).toContain("1 game pending");
});
it.each([
  ["same", "BONK", "+$64", "#1 · $128 this week", "leader-bonk.png"],
  [
    "pair",
    "BONK",
    "+$18",
    "WIF",
    "+$46",
    "#2 · $18 this week",
    "#1 · $46 this week",
    "leader-bonk.png",
    "leader-wif.png",
  ],
  ["battle", "Both Cards", "+$18", "+$46"],
  ["split", "BONK", "+$18"],
  ["waiting", "Pending", "verified"],
  ["zero", "No score", "compensated"],
])("shows %s insured value and standings without payout actions", async (state, ...words) => {
  const html = await fixture(state);
  for (const word of [...words, "Devnet", "Insured value", "/leaderboard", "Leaderboard ›"])
    expect(html).toContain(word);
  expect(html).not.toMatch(/claim|earnings|balance|fee|proceeds|buyback|sale|<button/i);
  if (state === "split") expect(html.match(/\+\$/g)).toHaveLength(1);
});
it("dates a past delta at the exclusive Monday boundary", () => {
  const delta = board([room()], "devnet", monday).delta("a");
  expect(delta).toMatchObject({ start: monday, end: monday + 604800000 });
  if (!delta) throw new Error("Missing result");
  expect(render(withData(<BoardResult delta={delta} now={delta.end - 1} />))).toContain("this week");
  const past = render(withData(<BoardResult delta={delta} now={delta.end} />));
  expect(past).not.toContain("this week");
  expect(past).toMatch(/21 Dec.*28 Dec.*UTC/);
});

it("shows five offline token identities and scales bars to both leaders", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const html = await fixture("tie");
  for (const label of [
    "Leaderboard",
    "21 Dec – 28 Dec · UTC",
    "4d 12h left",
    "Token",
    "PENGU",
    "POPCAT",
    "#4",
    "#5",
    "$6,208",
    "$4,462",
    "$1,746",
  ])
    expect(html).toContain(label);
  expect(html.match(/\$12,416/g)).toHaveLength(2);
  expect(html.match(/BONK/g)).toHaveLength(2);
  expect(html.match(/<img [^>]*class="tk-logo"/g)).toHaveLength(5);
  const lights = html.match(/lit-logo[^>]*><img [^>]*>/g);
  expect(lights).toHaveLength(2);
  for (const light of lights ?? []) expect(light).toContain('crossorigin="anonymous"');
  expect(html.match(/width:100%/g)).toHaveLength(2);
  for (const width of ["50%", "35.9375%", "14.0625%"]) expect(html).toContain(`width:${width}`);
  expect(fetch).not.toHaveBeenCalled();
});
it("omits zero pending, the previous explanation and back link", async () => {
  expect(await fixture("empty")).not.toMatch(/pending|‹ Tokens|Games count/);
  expect(await fixture("pending")).not.toContain("Games count");
});
it("keeps the five scored rows visible beside a pending game", async () => {
  const html = await fixture("pending");
  expect(html).toContain("1 game pending");
  expect(html.match(/\$12,416/g)).toHaveLength(2);
});
it("uses a cached identity by mint and the evidence symbol for an unknown token", () => {
  const client = newDataClient();
  const { week } = board([room()], "devnet", monday);
  client.setQueryData(boardRead().queryKey, { ...week, now: monday, pending: 2 });
  client.setQueryData(mintIdentityRead(wif).queryKey, {
    network: "mainnet",
    mint: wif,
    symbol: "HAT",
    name: "Hat",
    image: "/dev/token-logos/wif.png",
    decimals: 5,
  });
  const html = render(withData(<Standings />, client));
  for (const word of ["HAT", "/dev/token-logos/wif.png", "BONK", "2 games pending"])
    expect(html).toContain(word);
  client.clear();
});
it("names the Leaderboard while the first read is pending", () => {
  expect(render(withData(<Standings />))).toContain("Leaderboard");
});
