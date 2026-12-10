import { describe, expect, it } from "vitest";
import { MARKET_KEYS } from "../src/lib/markets";
import { parseTicketSelection, type TicketSelection, ticketPath } from "../src/lib/ticketAddress";

const pm = "So11111111111111111111111111111111111111112";
const parse = (query: string) => parseTicketSelection(new URLSearchParams(query));

describe("the Borrow ticket address", () => {
  const roundTrip = (choice: TicketSelection) => {
    const url = new URL(ticketPath("my card", choice), "https://kasor.test");
    expect(url.pathname).toBe("/cards/my%20card/trade");
    expect(parseTicketSelection(url.searchParams)).toEqual(choice);
  };
  for (const market of MARKET_KEYS) {
    for (const side of ["long", "short"] as const) {
      it(`remembers ${side} ${market}`, () => roundTrip({ tab: "perps", market, side }));
    }
  }
  for (const side of ["yes", "no"] as const) {
    it(`remembers the prediction market and ${side}`, () =>
      roundTrip({ tab: "predictions", market: pm, side }));
  }
  it("opens Predictions without a market while the open markets are being read", () => {
    roundTrip({ tab: "predictions", side: "yes" });
  });
  it("remembers an opened market before a side is chosen", () => {
    roundTrip({ tab: "predictions", market: pm });
  });
  it("remembers Rip again and the pack picked", () => {
    roundTrip({ tab: "rip", pack: "eipokemon_50" });
  });
  it("opens Rip again before a pack is picked", () => {
    roundTrip({ tab: "rip" });
  });
  it("opens Rip again with no pack when the pack named cannot be a pack's code", () => {
    expect(parse("tab=rip&pack=no%20such%20pack!")).toEqual({ tab: "rip" });
  });
  it("remembers a Pack Split seat: the split and the answer", () => {
    roundTrip({ tab: "seat", split: "EPUwTH2ZB1Tnr4uCnNtbMHztFyXbqBetvPzXian4pYmE", answer: 1 });
  });
  it("remembers a seat in a split the Loan opens: the pack, the question and the answer", () => {
    roundTrip({ tab: "seat", machine: "pokemon_25", question: "gen1", answer: 0 });
  });
  it("remembers the label of the answer picked, so the split is not opened if the answer has changed meaning", () => {
    roundTrip({
      tab: "seat",
      machine: "eipokemon_50",
      question: "rarity",
      answer: 3,
      label: "Rare: under 300 copies or no count",
    });
  });
  it("opens Perps for a new split's seat with an unknown question or no answer", () => {
    expect(parse("tab=seat&machine=pokemon_25&question=colour&answer=0")).toEqual({
      tab: "perps",
      market: "SOL",
      side: "long",
    });
    expect(parse("tab=seat&machine=pokemon_25&question=gen1")).toEqual({
      tab: "perps",
      market: "SOL",
      side: "long",
    });
  });
  it("opens Perps for a seat whose split or answer cannot be read", () => {
    expect(parse("tab=seat&split=nope&answer=1")).toEqual({ tab: "perps", market: "SOL", side: "long" });
    expect(parse(`tab=seat&split=${pm}&answer=9`)).toEqual({ tab: "perps", market: "SOL", side: "long" });
    expect(parse(`tab=seat&split=${pm}`)).toEqual({ tab: "perps", market: "SOL", side: "long" });
    expect(parse(`tab=seat&split=${pm}&answer=`)).toEqual({ tab: "perps", market: "SOL", side: "long" });
  });
  it("defaults each unknown choice independently", () => {
    expect(parse("tab=nope&market=BTC&side=short")).toEqual({ tab: "perps", market: "BTC", side: "short" });
    expect(parse("market=constructor&side=yes")).toEqual({ tab: "perps", market: "SOL", side: "long" });
    expect(parse("tab=predictions&market=SOL&side=short")).toEqual({ tab: "predictions", side: "yes" });
    expect(parse(`tab=predictions&market=${pm}&side=long`)).toEqual({
      tab: "predictions",
      market: pm,
      side: "yes",
    });
  });
});
