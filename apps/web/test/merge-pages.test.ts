import { describe, expect, it } from "vitest";
import { mergeByKey } from "../src/lib/mergePages";

const card = (address: string, n = 0) => ({ address, n });

describe("joining the pages of a card list", () => {
  it("appends a page of new cards in order", () => {
    expect(mergeByKey([card("a"), card("b")], [card("c")], (c) => c.address).map((c) => c.address)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
  it("leaves out a card a later page repeats (paging overlap, or the same card listed twice by the service)", () => {
    const merged = mergeByKey(
      [card("a"), card("b")],
      [card("b", 1), card("c"), card("a", 2)],
      (c) => c.address,
    );
    expect(merged.map((c) => c.address)).toEqual(["a", "b", "c"]);
    expect(merged[1]?.n).toBe(0);
  });
  it("leaves out a card repeated inside one page", () => {
    expect(mergeByKey([], [card("a"), card("a", 1), card("b")], (c) => c.address)).toHaveLength(2);
  });
  it("is idempotent: the same page joined twice adds nothing", () => {
    const page = [card("x"), card("y")];
    const once = mergeByKey([], page, (c) => c.address);
    expect(mergeByKey(once, page, (c) => c.address)).toEqual(once);
  });
});
