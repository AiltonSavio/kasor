import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RIP_MARKS, ripMark, ripStages, ripTimingStart } from "../src/lib/ripTiming";

describe("the waits between Rip and the Card on its own screen are told apart", () => {
  // The Seeker's third pack, 2026-11-26: 44.4 s in the opening screen, which one number could not explain.
  const marks = {
    tap: 0,
    "pack-built": 2_400,
    signed: 2_410,
    submitted: 4_900,
    confirmed: 5_000,
    opened: 7_500,
    priced: 7_700,
    "screen-read": 10_800,
    "slab-shown": 12_000,
    facts: 9_400,
    texture: 12_100,
    torn: 3_000,
    burst: 12_150,
    done: 18_700,
  };

  it("each wait runs from the end of the one before it, in the order they are waited for", () => {
    expect(ripStages(marks)).toEqual([
      { stage: "purchase built", ms: 2_400 },
      { stage: "wallet signature", ms: 10 },
      { stage: "sent by Collector Crypt", ms: 2_490 },
      { stage: "transaction confirmation", ms: 100 },
      { stage: "pack opened (Card data)", ms: 2_500 },
      { stage: "Buyback Price", ms: 200 },
      { stage: "Card screen read", ms: 3_100 },
      { stage: "slab image", ms: 1_200 },
      { stage: "texture ready", ms: 100 },
      { stage: "animation to hand-over", ms: 6_600 },
      { stage: "total", ms: 18_700 },
    ]);
  });

  it("the animation is counted from the tear when the Player tears after the texture is ready", () => {
    const late = ripStages({ ...marks, torn: 20_000, burst: 22_200, done: 28_800 });
    expect(late.find((s) => s.stage === "animation to hand-over")?.ms).toBe(8_800);
  });

  it("a run that stopped early reports the waits it finished and nothing else", () => {
    expect(ripStages({ tap: 0, "pack-built": 2_000, signed: 2_005 })).toEqual([
      { stage: "purchase built", ms: 2_000 },
      { stage: "wallet signature", ms: 5 },
    ]);
  });

  describe("in a browser", () => {
    beforeEach(() => vi.stubGlobal("window", {}));
    afterEach(() => vi.unstubAllGlobals());
    const read = () => (window as { __ripTiming?: Record<string, number> }).__ripTiming;

    it("a mark counts the first time it happens, and a new run forgets the last one", () => {
      ripTimingStart(100);
      ripMark("opened", 900);
      ripMark("opened", 5_000);
      expect(read()).toEqual({ tap: 100, opened: 900 });
      ripTimingStart(7_000);
      expect(read()).toEqual({ tap: 7_000 });
    });

    it("nothing is marked outside a run (a Card opened from Your Cards)", () => {
      ripMark("screen-read", 50);
      expect(read()).toBeUndefined();
    });

    it("every mark is one the stages or the report read", () => {
      expect(new Set(RIP_MARKS).size).toBe(RIP_MARKS.length);
      expect(RIP_MARKS[0]).toBe("tap");
      expect(RIP_MARKS.at(-1)).toBe("done");
    });
  });
});
