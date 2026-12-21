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
  const html = screen("pay");
  for (const text of [
    "Pay 37.50 test USDC",
    "<strong>50%</strong><span>$25 Pack</span>",
    "<strong>50%</strong><span>$50 Pack</span>",
    "/packs/eionepiece_25",
    "/packs/eionepiece_50",
    "The room can’t start</span><strong>Your Entry back",
    "Your Card can’t be delivered</span><strong>Your Pack’s price back",
    "Leave",
  ])
    expect(html).toContain(text);
});
it("asks the second Player to wait for the first, then to pay", () => {
  expect(screen("pay", ben)).toContain("pays first");
  expect(screen("pay", ben)).not.toContain("Pay 37.50 test USDC</");
  const html = screen("pay-waiting", ben);
  expect(html).toContain("Pay 37.50 test USDC");
  expect(html).toContain("within 24 min");
  expect(html).not.toContain("Take my Entry back");
});
it("lets the first Player take the Entry back while nobody joined, and not once a payment is on its way", () => {
  const html = screen("pay-waiting");
  expect(html).toContain("Take my Entry back");
  expect(html).toContain("If they don’t pay in 24 min, your 37.50 test USDC comes back.");
  expect(screen("pay-sent")).toContain("Payment sent");
  expect(screen("pay-sent")).not.toContain(">Leave<");
});
it("tells each Player what they got, with the same Cards, receipts and proof", () => {
  const [ana, other] = [screen("play-finished"), screen("play-finished", ben)];
  expect(ana).toContain("You got Roronoa Zoro OP01-025");
  expect(other).toContain("You got Nami OP01-016");
  expect(ana).toContain("Insured value $61.20");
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
  ["play-refunded", "Your 37.50 test USDC is back in your wallet"],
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
  expect(html).toContain("Your 37.50 test USDC is on its way back.");
  expect(html).not.toContain("Take my Entry back");
});
it("does not promise a Card its Player gave up", () => {
  const html = screen("play-given-up");
  expect(html).toContain("You got $50 back");
  expect(html).toContain("You gave its Card up");
  expect(html).not.toContain("On its way");
});
it("names a token by its address until its name is read", () => {
  const fixture = roomFixture("reserved");
  if (!fixture) throw new Error("reserved");
  const html = renderToStaticMarkup(withData(<RoomPanel {...fixture} identities={{}} />));
  expect(html).toContain("DezX…B263");
  expect(html).not.toContain("<bdi>Token</bdi>");
});
