import { describe, expect, it } from "vitest";
import { windowLeft } from "../src/lib/cardData";
import type { SoldSale } from "../src/lib/checkout/soldSale";
import {
  readSold,
  recordSaleFacts,
  recordSalePayout,
  recordSold,
  type SoldRecord,
  saleOfRecord,
  soldRecord,
} from "../src/lib/history";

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
    store.setItem("kasor:sold:ana", "{not json");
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

describe("a sale's words kept with its record, so Sold history says what the sold screen said", () => {
  const token = { mint: "Pengu11111111111111111111111111111111111111", symbol: "PENGUIN" };
  const base = { usdc: 11_900_000n, saleSignature: "s", token };
  it.each<[string, SoldSale]>([
    [
      "a swapped sale",
      { ...base, got: { kind: "token", amount: 7_812_000_000n, decimals: 6, signature: "w" } },
    ],
    [
      "devnet's rehearsed sale",
      { ...base, got: { kind: "token", rehearsed: true, amount: 7_855_000_000n, decimals: 6 } },
    ],
    ["a USDC sale", { ...base, got: { kind: "usdc" } }],
    ["the USDC kept", { ...base, got: { kind: "usdc-left" } }],
    ["an unresolved swap", { ...base, got: { kind: "swap-unconfirmed" } }],
  ])("keeps %s through the browser's storage", (_, sale) => {
    const store = memory();
    recordSold(store, "ana", { card: "c", name: "Zoroark", at: 1, signature: "s", refund: "11900000" });
    recordSaleFacts(store, "ana", "c", sale);
    expect(saleOfRecord(soldRecord(store, "ana", "c"))).toEqual(sale);
  });
  it("keeps no unfinished sale: a swap still waiting or on its way is not its last word", () => {
    const store = memory();
    recordSold(store, "ana", { card: "c", name: "Zoroark", at: 1, signature: "s", refund: "11900000" });
    recordSaleFacts(store, "ana", "c", { ...base, got: { kind: "swapping" } });
    expect(soldRecord(store, "ana", "c")?.sale).toBeUndefined();
  });
  it("keeps a sale's words only on the record of that sale", () => {
    const store = memory();
    recordSold(store, "ana", { card: "c", name: "Zoroark", at: 1, signature: "other", refund: "1" });
    recordSaleFacts(store, "ana", "c", { ...base, got: { kind: "usdc" } });
    expect(soldRecord(store, "ana", "c")?.sale).toBeUndefined();
  });
  it("reads a record from before as no sale's words", () => {
    expect(saleOfRecord({ card: "c", name: "Zoroark", at: 1 })).toBeUndefined();
  });
});
