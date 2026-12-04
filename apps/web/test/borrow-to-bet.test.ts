import { describe, expect, it } from "vitest";
import { SPEC_LIMITS } from "../src/lib/borrow";
import type { Reveal } from "../src/lib/flow";
import { cardsToBetWith } from "../src/lib/pm/borrowToBet";

const NOW = 1_800_000_000;
const HOUR = 3600;
const card = (name: string, buyback: bigint, windowLeft: number | undefined): Reveal => ({
  card: { address: `${name}-address`, name, imageUrl: `https://example.test/${name}.png` } as Reveal["card"],
  buyback,
  buybackEndsAt: windowLeft === undefined ? undefined : new Date((NOW + windowLeft) * 1000),
  packType: "pokemon_25",
});
const PIKACHU = card("Pikachu & Zekrom GX PSA 9", 35_700_000n, 70 * HOUR);
const GOLDEEN = card("Misty's Goldeen PSA 9", 11_900_000n, 70 * HOUR);
const market = { end: NOW + 12 * HOUR };

describe("the Cards a Player can borrow against for a bet", () => {
  it("offers each Card that can borrow now, with what it lends and the Loan's Deadline", () => {
    const cards = cardsToBetWith({
      cards: [PIKACHU, GOLDEEN],
      limits: SPEC_LIMITS,
      market,
      now: NOW,
      network: "devnet",
    });
    expect(cards.map((c) => [c.reveal.card.name, c.range.min, c.range.max, c.deadline])).toEqual([
      ["Pikachu & Zekrom GX PSA 9", 5_000_000n, 32_130_000n, BigInt(NOW + 66 * HOUR)],
      ["Misty's Goldeen PSA 9", 5_000_000n, 10_710_000n, BigInt(NOW + 66 * HOUR)],
    ]);
  });

  it("leaves out a Card too cheap to borrow against, one whose buyback window has ended, and one with too little time left", () => {
    const cards = cardsToBetWith({
      cards: [
        card("Cheap", 4_000_000n, 70 * HOUR),
        card("Ended", 35_700_000n, undefined),
        card("Almost over", 35_700_000n, 5 * HOUR),
        PIKACHU,
      ],
      limits: SPEC_LIMITS,
      market,
      now: NOW,
      network: "devnet",
    });
    expect(cards.map((c) => c.reveal.card.name)).toEqual(["Pikachu & Zekrom GX PSA 9"]);
  });

  it("on mainnet leaves out a Card whose Loan would be due within 6 hours of the market closing", () => {
    const soon = card("Due soon", 35_700_000n, 20 * HOUR);
    const cards = cardsToBetWith({
      cards: [soon, PIKACHU],
      limits: SPEC_LIMITS,
      market,
      now: NOW,
      network: "mainnet",
    });
    expect(cards.map((c) => c.reveal.card.name)).toEqual(["Pikachu & Zekrom GX PSA 9"]);
    const devnet = cardsToBetWith({
      cards: [soon],
      limits: SPEC_LIMITS,
      market,
      now: NOW,
      network: "devnet",
    });
    expect(devnet).toHaveLength(1);
  });
});
