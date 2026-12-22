import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { roomFixture } from "@/app/dev/games/roomFixture";
import { RoomPanel } from "@/components/tokens/RoomLobby";
import { withData } from "./helpers/dataRoot";

vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
const ben = "Wil11111111111111111111111111111111111111111";
function screen(state: string, wallet?: string) {
  const fixture = roomFixture(state);
  if (!fixture) throw new Error(state);
  return renderToStaticMarkup(withData(<RoomPanel {...fixture} wallet={wallet ?? fixture.wallet} />));
}
it("shows the Entry, both prices, each Pack's own odds and what happens when it fails, before anyone pays", () => {
  const html = screen("choosing");
  for (const text of [
    "Entry 37.50 USDC",
    "50% chance of either Pack",
    "Invite a friend for 37.50",
    "Find a Player for 37.50",
    "If nobody joins in 30 min, you are refunded.",
    "50%: the $25 Pack",
    "50%: the $50 Pack",
    "/packs/eionepiece_25",
    "/packs/eionepiece_50",
    "The room can’t start</span><strong>Your Entry back",
    "Your Card can’t be delivered</span><strong>Your Pack’s price back",
  ])
    expect(html).toContain(text);
});
it("asks an invited friend for one press, and only once the first payment is in", () => {
  const html = screen("invited");
  expect(html).toContain("Join for 37.50");
  expect(html).toContain("Wil1…1111 paid and is waiting for you, 24 min left.");
  expect(html).not.toContain("Take my Entry back");
  const fixture = roomFixture("invited");
  if (!fixture?.result.play) throw new Error("invited");
  fixture.result.play = { ...fixture.result.play, stage: "entry", entries: ["sent", "due"] };
  const early = renderToStaticMarkup(withData(<RoomPanel {...fixture} />));
  expect(early).toContain("payment is still arriving");
  expect(early).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*(<[^>]*>)*Join for 37.50/);
});
it("lets the first Player share the room and take the Entry back while nobody joined", () => {
  const html = screen("waiting-private");
  for (const text of ["Waiting for your friend", "Share invite", "Take my Entry back"])
    expect(html).toContain(text);
  expect(html).toContain("If nobody joins in 24 min, your 37.50 USDC comes back.");
  expect(screen("waiting-public")).toContain("Finding a Player");
  expect(screen("waiting-public")).not.toContain("Share invite");
  expect(screen("pay-sent")).toContain("Payment sent");
  expect(screen("pay-sent")).not.toContain("Take my Entry back");
});
it("says paying is closed, with nothing to press, where the server takes no Entry", () => {
  const fixture = roomFixture("choosing");
  if (!fixture) throw new Error("choosing");
  const result = { ...fixture.result, paying: false };
  const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} result={result} />));
  expect(html).toContain("Paying is closed right now.");
  expect(html.match(/disabled=""/g)).toHaveLength(2);
});
it("puts the Player's own token on both Packs until someone joins, then each Player's on one", () => {
  const logos = (state: string) =>
    screen(state)
      .split('class="pack-img pack-face"')
      .slice(1)
      .map((face) => (/BONK|WIF/.exec(face.split("</svg>")[0]) ?? ["Kasor"])[0]);
  for (const state of ["choosing", "waiting-private"]) expect(logos(state)).toEqual(["BONK", "BONK"]);
  for (const state of ["play-buying", "play-assigning", "play-finished"])
    expect(logos(state)).toEqual(["BONK", "WIF"]);
});
it("keeps a Pack closed until its own Card is out", () => {
  const html = screen("play-opening");
  expect(html.match(/class="face-shut"/g)).toHaveLength(1);
  expect(html.match(/class="face-torn"/g)).toHaveLength(1);
  expect(html).toContain("$24.80");
  expect(html).not.toContain("Roronoa");
});
it("tells each Player what they got, with the same Cards, receipts and proof", () => {
  const [ana, other] = [screen("play-finished"), screen("play-finished", ben)];
  expect(ana).toContain("You got Roronoa Zoro OP01-025");
  expect(other).toContain("You got Nami OP01-016");
  expect(ana).toContain("Insured at $61.20, now in your wallet.");
  for (const html of [ana, other]) {
    for (const text of [
      "Receipts and proof",
      "$25 Pack bought",
      "Card from the $50 Pack delivered",
      "cc-1",
      "Proof of",
    ])
      expect(html).toContain(text);
    expect(html).toContain("Keep or sell this Card");
    expect(html).not.toMatch(/\b(won|win|winner)\b/i);
  }
});
it.each([
  ["play-buying", "Both Entries paid"],
  ["play-assigning", "Choosing who gets which Pack"],
  ["play-opening", "You got the $50 Pack"],
  ["play-paid-back", "You got $50 back"],
  ["play-refunded", "Your 37.50 USDC is back in your wallet"],
])("%s says %s", (state, words) => {
  const html = screen(state);
  expect(html).toContain(words);
  expect(html).not.toContain("Room expired");
  expect(html).not.toContain("Paying opens soon");
});
it("tells a Player who never paid that nothing was charged, not that money came back", () => {
  const html = screen("play-refunded", ben);
  expect(html).toContain("You were not charged");
  expect(html).not.toContain("back in your wallet");
});
it("shows an Entry on its way back, with nothing left to press", () => {
  const html = screen("pay-leaving");
  expect(html).toContain("Your 37.50 USDC is on its way back.");
  expect(html).not.toContain("Take my Entry back");
});
it("does not promise a Card its Player gave up", () => {
  const html = screen("play-given-up");
  expect(html).toContain("You got $50 back");
  expect(html).toContain("You gave its Card up");
  expect(html).not.toContain("On its way");
});
it("names a token by its address until its name is read", () => {
  const fixture = roomFixture("waiting-private");
  if (!fixture) throw new Error("waiting-private");
  const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} identities={{}} />));
  expect(html).toContain("DezX…B263");
  expect(html).not.toContain("<bdi>Token</bdi>");
});
