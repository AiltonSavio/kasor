import { describe, expect, it } from "vitest";
import { windowLeft } from "../src/lib/cardData";
import { readSold, recordSalePayout, recordSold, type SoldRecord, soldRecord } from "../src/lib/history";

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};
const sale = (card: string, at: number): SoldRecord => ({
  card,
  name: `Card ${card}`,
  refund: "53550000",
  at,
});

describe("Cards this browser saw sold", () => {
  it("keeps each wallet's sales apart, newest first", () => {
    const store = memory();
    recordSold(store, "ana", sale("c1", 1));
    recordSold(store, "ana", sale("c2", 2));
    recordSold(store, "ben", sale("c3", 3));
    expect(readSold(store, "ana").map((r) => r.card)).toEqual(["c2", "c1"]);
    expect(readSold(store, "ben").map((r) => r.card)).toEqual(["c3"]);
    expect(readSold(store, "cy")).toEqual([]);
  });
  it("finds one Card's sale and records a Card once", () => {
    const store = memory();
    recordSold(store, "ana", sale("c1", 1));
    recordSold(store, "ana", sale("c1", 5));
    expect(readSold(store, "ana")).toHaveLength(1);
    expect(soldRecord(store, "ana", "c1")?.refund).toBe("53550000");
    expect(soldRecord(store, "ana", "nope")).toBeUndefined();
  });
  it("fills a confirmed sale's payout by signature and preserves a later sale of the same Card", () => {
    const store = memory();
    const pending = { card: "c", name: "Luffy", at: 10, signature: "second" };
    recordSold(store, "ana", pending);
    recordSalePayout(store, "ana", "c", "first", 5_000_000n);
    expect(readSold(store, "ana")).toEqual([pending]);
    recordSalePayout(store, "ana", "c", "second", 12_000_000n);
    expect(readSold(store, "ana")).toEqual([{ ...pending, refund: "12000000" }]);
  });

  it("survives damaged storage", () => {
    const store = memory();
    store.setItem("card-margin:sold:ana", "{not json");
    expect(readSold(store, "ana")).toEqual([]);
    recordSold(store, "ana", sale("c1", 1));
    expect(readSold(store, "ana")).toHaveLength(1);
  });
});

describe("time left in the Buyback Window", () => {
  const now = new Date("2026-11-23T12:00:00Z");
  it("counts down in days and hours, then minutes", () => {
    expect(windowLeft(new Date("2026-12-23T12:00:00Z"), now)).toBe("30d 0h left");
    expect(windowLeft(new Date("2026-11-23T14:05:00Z"), now)).toBe("2h 05m left");
    expect(windowLeft(new Date("2026-11-23T12:20:00Z"), now)).toBe("20m left");
  });
  it("says Passed once it ends and nothing when the end is unknown", () => {
    expect(windowLeft(new Date("2026-11-23T11:59:00Z"), now)).toBe("Passed");
    expect(windowLeft(undefined, now)).toBeUndefined();
  });
});
