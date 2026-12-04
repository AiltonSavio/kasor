import { describe, expect, it } from "vitest";
import { type OwnedRow, sortOwned } from "../src/lib/yoursSections";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 4);
const row = (card: string, value: bigint, daysLeft?: number): OwnedRow => ({
  kind: "owned",
  card,
  name: card,
  value,
  windowEndsAt: daysLeft === undefined ? undefined : new Date(now + daysLeft * DAY),
});

describe("sorting the Owned Cards", () => {
  const rows = [
    row("aurorus", 13_600_000n, 28),
    row("deposited", 50_000_000n),
    row("misty", 11_900_000n, 29.9),
    row("iron", 17_850_000n, 27.5),
  ];

  it("puts the newest pull first: the one whose sell-back window has the most time left", () => {
    expect(sortOwned(rows, "newest").map((r) => r.card)).toEqual(["misty", "aurorus", "iron", "deposited"]);
  });

  it("puts the highest value first", () => {
    expect(sortOwned(rows, "value").map((r) => r.card)).toEqual(["deposited", "iron", "aurorus", "misty"]);
  });

  it("puts the Card with the least time left to sell back first, and a Card with no window last", () => {
    expect(sortOwned(rows, "time-left").map((r) => r.card)).toEqual([
      "iron",
      "aurorus",
      "misty",
      "deposited",
    ]);
  });

  it("leaves the rows it was given in their order", () => {
    sortOwned(rows, "value");
    expect(rows.map((r) => r.card)).toEqual(["aurorus", "deposited", "misty", "iron"]);
  });
});
