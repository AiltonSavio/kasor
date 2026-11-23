import { describe, expect, it } from "vitest";
import { foilPieces, markRisen, TEAR_MS, takeRise, tearDuration } from "@/lib/ripMotion";

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};

describe("the rip's motion", () => {
  it("shortens the tear to a beat when reduced motion is asked for", () => {
    expect(tearDuration(false)).toBe(TEAR_MS);
    expect(tearDuration(true)).toBeLessThan(300);
  });

  it("lets the ripped Card rise once, and no other Card or reload", () => {
    const store = memory();
    markRisen(store, "CardA");
    expect(takeRise(store, "CardB")).toBe(false);
    expect(takeRise(store, "CardA")).toBe(true);
    expect(takeRise(store, "CardA")).toBe(false);
  });

  it("survives blocked storage", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(() => markRisen(blocked, "A")).not.toThrow();
    expect(takeRise(blocked, "A")).toBe(false);
  });

  it("makes the same foil from the same seed, spread across the width and falling", () => {
    const a = foilPieces(80, 390);
    expect(a).toEqual(foilPieces(80, 390));
    expect(a).toHaveLength(80);
    expect(a.every((p) => p.x >= 78 && p.x <= 312 && p.vy > 0)).toBe(true);
  });
});
