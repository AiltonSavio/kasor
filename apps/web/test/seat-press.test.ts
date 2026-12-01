// Ticket 77: Borrow & take on the split screen starts the Card's seat borrow once, and never from a link or later.
import { describe, expect, it } from "vitest";
import { pressedOnArrival, pressOnArrival } from "../src/lib/packSplit/seatPress";

const CARD = "So11111111111111111111111111111111111111112";
const NEW = { machine: "pokemon_25", question: "gen1", answer: 0 } as const;

describe("the split screen's press on the Card's seat ticket", () => {
  it("is for the seat and Card it named, once", () => {
    pressOnArrival(CARD, NEW, 1_000);
    expect(pressedOnArrival(CARD, { ...NEW, answer: 1 }, 2_000)).toBe(false);
    expect(pressedOnArrival(CARD, NEW, 2_000)).toBe(true);
    expect(pressedOnArrival(CARD, NEW, 2_000, true)).toBe(true);
    expect(pressedOnArrival(CARD, NEW, 2_000)).toBe(false);
  });

  it("is gone after a minute", () => {
    pressOnArrival(CARD, NEW, 1_000);
    expect(pressedOnArrival(CARD, NEW, 61_000)).toBe(false);
  });
});
