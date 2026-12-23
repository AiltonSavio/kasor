import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { battleFixture } from "@/app/dev/games/battleFixture";
import { battleResultFixture } from "@/app/dev/results/battleResultFixture";
import { fixtureCards } from "@/app/dev/results/resultFixture";
import { RoomPanel } from "@/components/tokens/RoomLobby";
import { ResultPanel } from "@/components/tokens/RoomResult";
import { cardDataRead } from "@/lib/data/cards";
import { newDataClient } from "@/lib/data/client";
import type { CardDetails } from "@/server/cardData";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
const plain = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
function room(state: string) {
  const fixture = battleFixture(state);
  if (!fixture) throw new Error(state);
  const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} />));
  return { html, text: plain(html) };
}
function result(state: string, seat?: 0 | 1) {
  const fixture = battleResultFixture(state);
  if (!fixture) throw new Error(state);
  const client = newDataClient();
  for (const { address, fullName, image } of fixtureCards) {
    const details: CardDetails = { facts: [], fullName, imageUrl: image };
    client.setQueryData(cardDataRead(address).queryKey, details);
  }
  const html = renderToStaticMarkup(withData(<ResultPanel result={fixture} seat={seat} />, client));
  return { html, text: plain(html) };
}
function inOrder(text: string, words: string[]) {
  let at = 0;
  for (const word of words) {
    const next = text.indexOf(word, at);
    expect(next, `${word} after ${text.slice(0, at)}`).toBeGreaterThanOrEqual(at);
    at = next + word.length;
  }
}
const rules = [
  "Higher Buyback Price takes both Cards",
  "You can end with none",
  "Exact tie: each keeps their own",
];
const before = ["choosing", "waiting", "invited"];
const during = ["buying", "packs-bought", "packs-late", "late", "late-signing", "late-tap"];
const rooms = [
  ...before,
  ...during,
  "opening",
  "late-cards",
  "win",
  "loss",
  "tie",
  "none",
  "none-waiting",
  "win-one",
  "loss-one",
];
const results = ["win-one", "loss-one", "win", "loss", "tie", "none", "shared", "called-off"];

it.each([
  ["invited", "Join for 25"],
  ["choosing", "Invite a friend for 25"],
])("%s says a Player can end with no Card right before its main button", (state, button) => {
  const { html, text } = room(state);
  inOrder(text, ["Pack Battle", ...rules, button]);
  // In view: never inside something that has to be opened first.
  expect(html.split("<dialog")[0]).toContain("You can end with none");
});
it("never offers a chance at either Pack, which only a Mystery Pack Room has", () => {
  for (const state of rooms) expect(room(state).text).not.toMatch(/50%|chosen at random|either Pack/);
});
it("tells the invited Player who paid and how long is left", () => {
  expect(room("invited").text).toMatch(/Wil1…1111 paid and is waiting for you, 24 min left/);
});
it("says before paying how a Battle that cannot be decided ends", () => {
  const { text } = room("choosing");
  expect(text).toContain("The Battle can’t start");
  expect(text).toContain("A Pack doesn’t open in time");
  expect(text).toContain("Your own Card, or your Pack’s price back");
  inOrder(text, ["A Card you win doesn’t arrive", "Its Pack’s price"]);
});
it("shows no Card, value or winner until both values are final, even when one Pack is already open", () => {
  for (const state of during) {
    const { html, text } = room(state);
    expect(html).not.toContain("/dev/games/one-piece");
    expect(text).not.toMatch(/Luffy|Sabo|\$31|\$22|\b(won|wins)\b/);
  }
});
it("opens both Packs together with both values, and names no winner yet", () => {
  const { text } = room("opening");
  inOrder(text, ["Buyback Price", "You", "$31", "Wil1…1111", "$22"]);
  expect(text).not.toMatch(/\bwon\b/);
});
it.each([
  ["win", ["You won", "Both Cards", "Your Pack", "Monkey D. Luffy", "$31", "Wil1…1111", "Sabo", "$22"]],
  [
    "loss",
    ["Wil1…1111 won", "Both Cards", "You pulled", "Sabo", "$22", "Wil1…1111", "Monkey D. Luffy", "$31"],
  ],
  ["tie", ["Exact tie", "Each keeps their own", "You", "Monkey D. Luffy", "$25", "Wil1…1111", "Sabo", "$25"]],
  ["none", ["No Battle", "You keep your own Card", "You", "Monkey D. Luffy", "Wil1…1111", "$25 back"]],
])("a reload of a decided Battle and its result page tell the same %s", (state, words) => {
  for (const { html, text } of [room(state), result(state)]) {
    inOrder(text, words);
    expect(html).not.toContain("face-off");
    expect(text).not.toContain("Pay 25");
  }
});
it("names every amount that decides a Battle its Buyback Price, never its insured value", () => {
  for (const state of rooms) expect(room(state).text).not.toMatch(/insured/i);
  for (const state of ["win", "loss", "tie", "win-one", "loss-one"])
    for (const { text } of [room(state), result(state)]) expect(text).toContain("Buyback Price");
});
it("the losing Player sees what their pull did for their token and no way to a Card they do not have", () => {
  const { html, text } = result("loss");
  inOrder(text, ["Insured value · Devnet", "WIF", "+$31", "BONK", "+$22"]);
  expect(links(html).filter((href) => href.startsWith("/cards"))).toEqual([]);
  expect(text).toContain("Play again");
  expect(links(html).find((href) => href.includes("again="))).toContain("mode=battle");
  expect(text).not.toContain("You won");
});
it("the winner goes to both Cards, and each Player of a tie to their own", () => {
  expect(result("win").text).toContain("See your Cards");
  expect(links(result("win").html)).toContain("/cards");
  expect(links(result("tie").html)).toContain(`/cards/${fixtureCards[0].address}`);
});
it("a stranger sees the result from the Seat that shared it, never as their own", () => {
  inOrder(result("shared").text, ["Ana1…1111 won", "Both Cards"]);
  inOrder(result("shared", 1).text, ["Ana1…1111 won", "Both Cards", "Wil1…1111 pulled"]);
  for (const seat of [undefined, 0, 1] as const)
    expect(result("shared", seat).text).not.toMatch(/\bYou\b|\byour\b|Play again/i);
});
it.each([
  ["paid", false, ["Your own Card, or $25 back", "Waiting for your Card"]],
  ["opened", true, ["Your own Card, or $25 back", "On the way to your wallet"]],
  ["held", true, ["You keep your own Card", "Kasor holds it for you"]],
  ["delivered", true, ["You keep your own Card", "In your wallet"]],
  ["compensated", false, ["You get $25 back", "In your wallet"]],
] as const)(
  "without a value in time, a Player whose Pack is %s has their Card or its price, never a guess",
  (state, arrived, words) => {
    const fixture = battleFixture("none");
    const play = fixture?.result.play;
    if (!fixture || !play) throw new Error("none");
    play.packs[1] = { ...play.packs[1], state, ...(arrived ? { card: play.packs[0].card } : {}) };
    const wallet = fixture.result.room?.seats[1].player;
    const text = plain(renderToStaticMarkup(withData(<RoomPanel {...fixture} wallet={wallet} />)));
    inOrder(text, ["No Battle", ...words]);
    if (state !== "compensated") expect(text).not.toContain("You get $25");
  },
);
it.each([
  ["win-one", ["You won", "One Card and $25", "$31", "$22", "No Card, $25 instead"]],
  ["loss-one", ["Wil1…1111 won", "One Card and $25", "You pulled", "$22", "No Card, $25 instead", "$31"]],
])("%s says the winner has a Pack's price in place of the Card that never came", (state, words) => {
  for (const { text } of [room(state), result(state)]) {
    inOrder(text, words);
    expect(text).not.toMatch(/both Cards|\$25 back/i);
  }
});
it("sends a winner of one Card to that Card, and one of two refunds to no Card", () => {
  const one = result("win-one");
  expect(one.text).toContain("See your Card ");
  expect(links(one.html)).toContain(`/cards/${fixtureCards[0].address}`);
  const fixture = battleResultFixture("win");
  if (!fixture) throw new Error("win");
  const pulls = fixture.pulls.map((pull) => ({ ...pull, state: "compensated" as const }));
  const text = plain(
    renderToStaticMarkup(withData(<ResultPanel result={{ ...fixture, pulls }} />, newDataClient())),
  );
  inOrder(text, ["You won", "$50"]);
  expect(text).not.toContain("See your Card");
});
it("a tie speaks for the reader alone when the other Player's Card never came", () => {
  const fixture = battleFixture("tie");
  if (!fixture?.result.play) throw new Error("tie");
  fixture.result.play.packs[1].state = "compensated";
  const text = plain(renderToStaticMarkup(withData(<RoomPanel {...fixture} />)));
  inOrder(text, ["Exact tie", "You keep your own Card", "No Card, $25 instead"]);
  expect(text).not.toContain("Each keeps their own");
});
it("dims the Pack of a Card that never came when the Card itself is not known", () => {
  const fixture = battleFixture("win-one");
  if (!fixture?.result.play) throw new Error("win-one");
  fixture.result.play.packs[1].card = undefined;
  const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} />));
  expect(html).toMatch(/data-missing="true"><div class="battle-unopened">/);
});
it("counts down to when the values must be in, an hour before the Cards are due", () => {
  expect(room("packs-late").text).toContain("If it isn’t decided in 40 min, there is no Battle.");
  const fixture = battleFixture("packs-late");
  if (!fixture) throw new Error("packs-late");
  const text = plain(
    renderToStaticMarkup(
      withData(<RoomPanel {...fixture} fixedNow={(fixture.fixedNow ?? 0) + 41 * 60_000} />),
    ),
  );
  expect(text).toContain("Time is up. Checking how it ended.");
});
it("never says chance gives out the Packs, even while the server calls the stage assigning", () => {
  const fixture = battleFixture("packs-bought");
  if (!fixture?.result.play) throw new Error("packs-bought");
  fixture.result.play.stage = "assigning";
  const text = plain(renderToStaticMarkup(withData(<RoomPanel {...fixture} />)));
  expect(text).not.toContain("Choosing who gets");
  expect(text).toContain("Opening them together");
});
it("shows the result from the reader's own Seat when a pull does not say whose it was", () => {
  const fixture = battleResultFixture("win");
  if (!fixture) throw new Error("win");
  const pulls = fixture.pulls.map(({ seat: _, ...pull }) => pull);
  const text = plain(
    renderToStaticMarkup(withData(<ResultPanel result={{ ...fixture, you: 1, pulls }} />, newDataClient())),
  );
  expect(text).toContain("Ana1…1111 won Both Cards");
});
it("a Battle that was called off is named as a Battle", () => {
  const { text } = result("called-off");
  expect(text).toContain("Pack Battle");
  expect(text).not.toContain("Mystery");
});
it("uses none of the words a Battle must not show", () => {
  for (const { text } of [...rooms.map(room), ...results.map((state) => result(state))])
    expect(text).not.toMatch(/Collector Crypt|\bDraw\b|simulated|Mystery/i);
});
