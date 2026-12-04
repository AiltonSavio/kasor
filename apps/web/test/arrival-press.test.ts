import { describe, expect, it } from "vitest";
import { claimPress, peekPress, pressOnArrival } from "../src/lib/arrivalPress";

const CARD = "So11111111111111111111111111111111111111112";
const MARKET = "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy";
const NEW = { tab: "seat", machine: "pokemon_25", question: "gen1", answer: 0 } as const;
const BET = { tab: "predictions", market: MARKET, side: "no" } as const;
const PRESS = { price: 10_470_000n, imageUrl: "https://example.test/latios.png", name: "Latios" };

describe("a press handed to the Card's ticket on arrival", () => {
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

  it("carries a bet from a market's sheet to the same market and side on the Card's Predictions tab", () => {
    pressOnArrival(CARD, BET, PRESS, 1_000);
    expect(peekPress(CARD, { ...BET, side: "yes" }, 2_000)).toBeUndefined();
    expect(peekPress(CARD, { tab: "predictions", market: MARKET }, 2_000)).toBeUndefined();
    expect(claimPress(CARD, BET, 2_000)).toEqual(PRESS);
  });

  it("is never taken by a ticket that names no seat and no market's side", () => {
    pressOnArrival(CARD, BET, PRESS, 1_000);
    expect(claimPress(CARD, { tab: "perps", market: "SOL", side: "long" }, 2_000)).toBeUndefined();
  });
});
