import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHAPE,
  lastListWallet,
  readShape,
  readSizes,
  saveShape,
  saveSizes,
  seedShapeAfterRip,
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

  it("draws one section of two rows on a first visit, with no wallet, or from damaged storage", () => {
    const store = memory();
    expect(readShape(store, undefined)).toEqual([2]);
    store.setItem("card-margin:yours-shape:ana", "{oops");
    expect(readShape(store, "ana")).toEqual([2]);
    saveShape(store, "cy", [0, 0]);
    expect(readShape(store, "cy")).toEqual([2]);
  });

  it("caps a long section at six rows: the rest is below the fold", () => {
    const store = memory();
    saveShape(store, "ana", [40]);
    expect(readShape(store, "ana")).toEqual([6]);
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
    store.setItem("card-margin:yours-sizes:ana", "{oops");
    expect(readSizes(store, "ana", 390, 1)).toBeUndefined();
    store.setItem("card-margin:yours-sizes:ana", JSON.stringify({ width: 390, tiles: "x", cards: [1] }));
    expect(readSizes(store, "ana", 390, 1)).toBeUndefined();
  });

  it("remember which wallet showed the list last, for the skeleton while a wallet reconnects", () => {
    const store = mem();
    expect(lastListWallet(store)).toBeUndefined();
    saveShape(store, "ana", [1, 1]);
    expect(lastListWallet(store)).toBe("ana");
  });
});

describe("a wallet's first rip (QA P2)", () => {
  it("leaves a one-row skeleton for the one Card it now holds, instead of the default two rows", () => {
    const store = memory();
    seedShapeAfterRip(store, "ana");
    expect(readShape(store, "ana")).toEqual([1]);
    expect(lastListWallet(store)).toBe("ana");
  });

  it("keeps a shape that is already remembered", () => {
    const store = memory();
    saveShape(store, "ana", [3, 2]);
    seedShapeAfterRip(store, "ana");
    expect(readShape(store, "ana")).toEqual([3, 2]);
  });
});
