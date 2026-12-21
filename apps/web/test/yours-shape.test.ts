import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHAPE,
  lastListWallet,
  readShape,
  readSizes,
  saveShape,
  saveSizes,
} from "../src/lib/yoursShape";

const memory = () => {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
};

describe("the Your Cards skeleton draws the sections the list had last time", () => {
  it("remembers each wallet's rows per section, and leaves out empty sections", () => {
    const store = memory();
    saveShape(store, "ana", [2, 0, 1, 3]);
    expect(readShape(store, "ana")).toEqual([2, 1, 3]);
    expect(readShape(store, "ben")).toEqual(DEFAULT_SHAPE);
  });

  it("draws one section of one row on a first visit, with no wallet, or from damaged storage", () => {
    const store = memory();
    expect(readShape(store, undefined)).toEqual([1]);
    store.setItem("kasor:yours-shape:ana", "{oops");
    expect(readShape(store, "ana")).toEqual([1]);
    saveShape(store, "cy", [0, 0]);
    expect(readShape(store, "cy")).toEqual([1]);
  });

  it("remembers a long section as one longer than a shelf drawn whole, so its skeleton is folded", () => {
    const store = memory();
    saveShape(store, "ana", [40]);
    expect(readShape(store, "ana")).toEqual([10]);
  });
});

describe("the list's measured heights (QA 2026-11-27, defect 6)", () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };

  it("come back only at the width they were measured at, for the sections the skeleton draws", () => {
    const store = mem();
    saveSizes(store, "ana", 390, { tiles: 140, cards: [347, 188, 171, 666, 154] });
    expect(readSizes(store, "ana", 390, 4)).toEqual({ tiles: 140, cards: [347, 188, 171, 666] });
    expect(readSizes(store, "ana", 390, 5)?.cards).toHaveLength(5);
    expect(readSizes(store, "ana", 412, 4)).toBeUndefined();
    expect(readSizes(store, "ana", 390, 6)).toBeUndefined();
    expect(readSizes(store, "ben", 390, 3)).toBeUndefined();
    expect(readSizes(store, undefined, 390, 3)).toBeUndefined();
  });

  it("ignore what is not a list of heights", () => {
    const store = mem();
    store.setItem("kasor:yours-sizes:ana", "{oops");
    expect(readSizes(store, "ana", 390, 1)).toBeUndefined();
    store.setItem("kasor:yours-sizes:ana", JSON.stringify({ width: 390, tiles: "x", cards: [1] }));
    expect(readSizes(store, "ana", 390, 1)).toBeUndefined();
  });

  it("remember which wallet showed the list last, for the skeleton while a wallet reconnects", () => {
    const store = mem();
    expect(lastListWallet(store)).toBeUndefined();
    saveShape(store, "ana", [1, 1]);
    expect(lastListWallet(store)).toBe("ana");
  });
});

describe("a first paint with no remembered list (QA P2)", () => {
  it("is one row, so a wallet's first kept Card does not move the footer", () => {
    expect(readShape(memory(), "new-wallet")).toEqual([1]);
  });
});
