import { describe, expect, it } from "vitest";
import { dotWindow } from "../src/lib/dots";

describe("the carousel's dots: at most seven, whatever the number of packs", () => {
  it("shows one dot per pack when they fit", () => {
    expect(dotWindow(4, 2).map((d) => d.index)).toEqual([0, 1, 2, 3]);
    expect(dotWindow(4, 2).every((d) => d.size === "full")).toBe(true);
  });

  it("keeps seven around the chosen pack, the edges smaller when more packs lie beyond", () => {
    const at0 = dotWindow(34, 0);
    expect(at0.map((d) => d.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(at0.at(-1)?.size).toBe("tiny");
    expect(at0.at(-2)?.size).toBe("small");
    expect(at0[0]?.size).toBe("full");

    const mid = dotWindow(34, 17);
    expect(mid.map((d) => d.index)).toEqual([14, 15, 16, 17, 18, 19, 20]);
    expect(mid.map((d) => d.size)).toEqual(["tiny", "small", "full", "full", "full", "small", "tiny"]);

    const end = dotWindow(34, 33);
    expect(end.map((d) => d.index)).toEqual([27, 28, 29, 30, 31, 32, 33]);
    expect(end[0]?.size).toBe("tiny");
    expect(end.at(-1)?.size).toBe("full");
  });

  it("always contains the chosen pack at full size", () => {
    for (let i = 0; i < 34; i++) {
      const d = dotWindow(34, i).find((x) => x.index === i);
      expect(d?.size).toBe("full");
    }
  });
});
