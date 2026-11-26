import { describe, expect, it } from "vitest";
import { DEFAULT_SHAPE, readShape, saveShape } from "../src/lib/yoursShape";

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
