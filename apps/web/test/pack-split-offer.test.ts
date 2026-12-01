// Ticket 77: what the pack page's Split tab offers for a question. A Player joins a split that is filling with the answer
// free, at that split's prices; only when none is, the Player opens a new split at today's prices.
import { describe, expect, it } from "vitest";
import { splitOffer } from "../src/lib/packSplit/offer";
import type { QuestionPrices, SplitSummary } from "../src/lib/packSplit/types";

const NOW = 1_800_000_000;
const ME = "Me11111111111111111111111111111111111111111";
const BEN = "Ben1111111111111111111111111111111111111111";

const gen1: QuestionPrices = {
  id: "gen1",
  title: "Is it a Gen 1 Pokémon?",
  answers: [
    { label: "Gen 1 Pokémon", price: "9540000", odds: 37 },
    { label: "Anything else", price: "15460000", odds: 63 },
  ],
};

function filling(over: Partial<SplitSummary> = {}): SplitSummary {
  return {
    address: "Split1111111111111111111111111111111111111",
    id: "8",
    state: "Open",
    machine: "pokemon_25",
    question: "gen1",
    title: "Is it a Gen 1 Pokémon?",
    answers: [
      { label: "Gen 1 Pokémon", price: "9400000", holder: BEN, refunded: false },
      { label: "Anything else", price: "15600000", refunded: false },
    ],
    joinDeadline: NOW + 1_200,
    buyDeadline: 0,
    decideDeadline: 0,
    ...over,
  };
}

describe("the Split tab's offer for a question", () => {
  it("opens a new split at today's prices when none is filling", () => {
    expect(splitOffer({ prices: gen1, open: [], me: ME, now: NOW })).toEqual({
      kind: "open",
      answers: [
        { label: "Gen 1 Pokémon", price: "9540000", odds: 37, taken: false },
        { label: "Anything else", price: "15460000", odds: 63, taken: false },
      ],
    });
  });

  it("joins a split that is filling, at its own prices, with the taken answer shown taken", () => {
    const s = filling();
    expect(splitOffer({ prices: gen1, open: [s], me: ME, now: NOW })).toEqual({
      kind: "join",
      split: s,
      fillsIn: 1_200,
      answers: [
        { label: "Gen 1 Pokémon", price: "9400000", odds: 37, taken: true },
        { label: "Anything else", price: "15600000", odds: 63, taken: false },
      ],
    });
  });

  it("leaves out a split about to close, one the Player is already in, and one about another question", () => {
    const closing = filling({ joinDeadline: NOW + 30 });
    const mine = filling({
      answers: [
        { label: "Gen 1 Pokémon", price: "9400000", holder: ME, refunded: false },
        { label: "Anything else", price: "15600000", refunded: false },
      ],
    });
    const other = filling({ question: "grade" });
    const full = filling({ state: "Full" });
    expect(splitOffer({ prices: gen1, open: [closing, mine, other, full], me: ME, now: NOW }).kind).toBe(
      "open",
    );
  });

  it("joins the split nearest to full when more than one is filling", () => {
    const quiet = filling({
      address: "Quiet111111111111111111111111111111111111",
      joinDeadline: NOW + 1_700,
    });
    const s = filling({ address: "Busy1111111111111111111111111111111111111", joinDeadline: NOW + 600 });
    const empty = filling({
      address: "Empty111111111111111111111111111111111111",
      answers: [
        { label: "Gen 1 Pokémon", price: "9400000", refunded: false },
        { label: "Anything else", price: "15600000", refunded: false },
      ],
    });
    const offer = splitOffer({ prices: gen1, open: [empty, quiet, s], me: ME, now: NOW });
    expect(offer.kind === "join" && offer.split.address).toBe(s.address);
  });
});
