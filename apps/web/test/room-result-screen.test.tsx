import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { roomFixture } from "@/app/dev/games/roomFixture";
import { fixtureCards, resultFixture } from "@/app/dev/results/resultFixture";
import { RoomPanel } from "@/components/tokens/RoomLobby";
import { ResultPanel } from "@/components/tokens/RoomResult";
import { cardDataRead } from "@/lib/data/cards";
import { newDataClient } from "@/lib/data/client";
import { tabOf } from "@/lib/navigation";
import { parseRoute, resultPath } from "@/lib/routes";
import type { CardDetails } from "@/server/cardData";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
function screen(state: string, seat?: 0 | 1) {
  const result = resultFixture(state);
  if (!result) throw new Error(state);
  const client = newDataClient();
  for (const { address, fullName, image } of fixtureCards) {
    const details: CardDetails = { facts: [], fullName, imageUrl: image };
    client.setQueryData(cardDataRead(address).queryKey, details);
  }
  const html = renderToStaticMarkup(withData(<ResultPanel result={result} seat={seat} />, client));
  return { html, text: html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "), result };
}
const links = (html: string) =>
  [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));

it("leads with the Player's own Card, then the other Card and what each token gained", () => {
  const { html, text, result } = screen("you");
  const order = [
    "You got",
    "Sabo",
    "$46.15",
    "$50 Pack",
    "$25 Pack",
    "$18",
    "BONK",
    "+$46.15",
    "WIF",
    "+$18",
  ];
  let at = 0;
  for (const words of order) {
    const next = text.indexOf(words, at);
    expect(next, `${words} after ${text.slice(0, at)}`).toBeGreaterThanOrEqual(at);
    at = next;
  }
  expect(links(html)).toContain(`/cards/${fixtureCards[1].address}`);
  expect(links(html)).toContain(
    `/tokens/${result.seats[0].mint}/games/room?pack=eionepiece_25&again=${result.id}`,
  );
  expect(text).toContain("Share");
});
it("someone else sees whose Card it is and a way into Games for that token, never a seat in the room", () => {
  const { html, text, result } = screen("shared", 1);
  expect(text).toContain("Wil1…1111 got");
  expect(text).toContain("Monkey D. Luffy");
  expect(text).not.toMatch(/You got|See your Card|Play again/);
  expect(links(html)).toContain(`/tokens/${result.seats[1].mint}/games?pack=eionepiece_25`);
  expect(links(html).filter((href) => /again=|invite|id=/.test(href))).toEqual([]);
});
it("without a sharer the higher Card leads", () => {
  expect(screen("shared").text).toContain("Ana1…1111 got Sabo");
});
it("a value still being verified is not shown as a number", () => {
  const { text } = screen("value-pending");
  expect(text).toContain("Value pending");
  expect(text).not.toContain("$46.15");
});
it("a Player whose Pack never opened sees what was paid back and no Card link", () => {
  const { html, text } = screen("recovered");
  expect(text).toContain("$50");
  expect(text).toContain("paid back");
  expect(text).not.toContain("You got Sabo");
  expect(links(html).filter((href) => href.startsWith("/cards/"))).toEqual([]);
  expect(text).toContain("Play again");
});
it("a room that was called off shows no Card, and its Players can still play again", () => {
  const { html, text } = screen("called-off");
  expect(text).toContain("both entries were paid back");
  expect(text).not.toMatch(/You got|Sabo|\+\$/);
  expect(links(html).some((href) => href.includes("&again="))).toBe(true);
});
it("the result's address keeps the sharer's Seat and stays on the Tokens tab", () => {
  expect(resultPath("abc", 1)).toBe("/games/results/abc?seat=1");
  expect(parseRoute("/games/results/abc?seat=1")).toEqual({ name: "game-result", id: "abc" });
  expect(tabOf("/games/results/abc")).toBe("tokens");
});
it.each([
  [
    "again",
    ["Play again", "Entry 42.50 test USDC", "Last time 37.50", "WIF", "Invite a friend"],
    "Find a Player",
  ],
  ["again-offered", ["Play again", "Entry 37.50 test USDC", "BONK"], "Invite a friend"],
  [
    "again-waiting",
    ["Share invite", "min left", "WIF", "Take my Entry back"],
    "Open the original invitation",
  ],
  ["finished", ["Room finished", "See the result"], "Start a new room"],
])("the table in state %s", (state, shown, hidden) => {
  const fixture = roomFixture(state);
  if (!fixture) throw new Error(state);
  const text = renderToStaticMarkup(withData(<RoomPanel {...fixture} />)).replace(/<[^>]+>/g, " ");
  for (const words of shown) expect(text).toContain(words);
  expect(text).not.toContain(hidden);
});
