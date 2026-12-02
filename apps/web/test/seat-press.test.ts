// Ticket 77: Borrow & take on the split screen starts the Card's seat borrow once, at the price it showed, and never from a
// link or a later visit.
import { describe, expect, it } from "vitest";
import { claimPress, peekPress, pressOnArrival } from "../src/lib/packSplit/seatPress";

const CARD = "So11111111111111111111111111111111111111112";
const NEW = { machine: "pokemon_25", question: "gen1", answer: 0 } as const;
const PRESS = { price: 10_470_000n, imageUrl: "https://example.test/latios.png", name: "Latios" };

describe("the split screen's press on the Card's seat ticket", () => {
  it("is claimed once, by the arrival at the seat and Card it named, with the price shown", () => {
    pressOnArrival(CARD, NEW, PRESS, 1_000);
    expect(claimPress(CARD, NEW, 2_000)).toEqual(PRESS);
    expect(claimPress(CARD, NEW, 2_000)).toBeUndefined();
  });

  it("is forgotten by an arrival at another seat: that press was abandoned", () => {
    pressOnArrival(CARD, NEW, PRESS, 1_000);
    expect(claimPress(CARD, { ...NEW, answer: 1 }, 2_000)).toBeUndefined();
    expect(claimPress(CARD, NEW, 2_000)).toBeUndefined();
  });

  it("is gone after a short while", () => {
    pressOnArrival(CARD, NEW, PRESS, 1_000);
    expect(claimPress(CARD, NEW, 31_000)).toBeUndefined();
  });

  it("can be read for the Card screen's first frame without being taken", () => {
    pressOnArrival(CARD, NEW, PRESS, 1_000);
    expect(peekPress(CARD, NEW, 2_000)).toEqual(PRESS);
    expect(claimPress(CARD, NEW, 2_000)).toEqual(PRESS);
    expect(peekPress(CARD, NEW, 2_000)).toBeUndefined();
  });
});
