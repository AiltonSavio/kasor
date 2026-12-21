import { renderToStaticMarkup as render } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/games/board/route";
import Fixture from "@/app/dev/board/[state]/page";
import { fixtureStandsFor } from "@/app/dev/devScreens";
import Page from "@/app/games/board/page";
import { BoardResult, Standings } from "@/components/tokens/Board";
import { boardRead } from "@/lib/data/board";
import { newDataClient } from "@/lib/data/client";
import { board, weekOf } from "@/lib/games/board";
import { tabOf } from "@/lib/navigation";
import { bonk, monday, room, wif } from "./helpers/board";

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
    coverage: { mystery: true, battle: false, split: false },
  });
  await client.fetchQuery(boardRead());
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith("/api/games/board");
  client.clear();
});
it("shows UTC bounds, time left, tied ranks, distinct mints and coverage in Tokens", async () => {
  const html = await fixture("tie");
  for (const text of [
    "UTC",
    "21 Dec",
    "28 Dec",
    "left",
    bonk,
    wif,
    "#3",
    "Mystery Pack Rooms",
    "Pack Split",
    "Pack Battles",
    "not counted yet",
    "Insured value",
    "Devnet",
  ])
    expect(html).toContain(text);
  expect(html.match(/#1/g)).toHaveLength(2);
  expect(tabOf("/games/board")).toBe("tokens");
  expect(fixtureStandsFor("/dev/board/tie")).toBe("/games/board");
});
it("distinguishes an empty week from pending evidence", async () => {
  expect(await fixture("empty")).toContain("No games scored this week");
  expect(await fixture("pending")).toContain("1 pending");
});
it.each([
  ["same", "BONK", "+$64", "#1"],
  ["pair", "BONK", "+$18", "WIF", "+$46", "#2"],
  ["battle", "Both Cards", "+$18", "+$46"],
  ["split", "BONK", "+$18"],
  ["waiting", "Pending", "verified"],
  ["zero", "No score", "compensated"],
])("shows %s insured value and standings without payout actions", async (state, ...words) => {
  const html = await fixture(state);
  for (const word of [...words, "Devnet", "Insured value", "/games/board"]) expect(html).toContain(word);
  expect(html).not.toMatch(/claim|earnings|balance|fee|proceeds|buyback|sale|<button/i);
  if (state === "split") expect(html.match(/\+\$/g)).toHaveLength(1);
});
it("dates a past delta at the exclusive Monday boundary", () => {
  const delta = board([room()], "devnet", monday).delta("a");
  expect(delta).toMatchObject({ start: monday, end: monday + 604800000 });
  if (!delta) throw new Error("Missing result");
  expect(render(<BoardResult delta={delta} now={delta.end - 1} />)).toContain("this week");
  const past = render(<BoardResult delta={delta} now={delta.end} />);
  expect(past).not.toContain("this week");
  expect(past).toMatch(/21 Dec.*28 Dec.*UTC/);
});
