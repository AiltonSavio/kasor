import { describe, expect, it } from "vitest";
import { displayName, niceName } from "@/lib/cardName";

describe("niceName", () => {
  it("puts capitals words in title case and keeps grading words and numbers", () => {
    expect(niceName("2024 #CPABM BRADEN MONTGOMERY PSA 9")).toBe("2024 #CPABM Braden Montgomery PSA 9");
    expect(niceName("2022 POKEMON JPN. S-P MISCHIEVOUS PICHU CGC 10")).toBe(
      "2022 Pokemon JPN. S-P Mischievous Pichu CGC 10",
    );
  });

  it("keeps card types and Roman numerals", () => {
    expect(niceName("CHARIZARD VMAX GX EX BGS 9.5")).toBe("Charizard VMAX GX EX BGS 9.5");
    expect(niceName("FINAL FANTASY VIII CARD")).toBe("Final Fantasy VIII Card");
  });

  it("handles hyphens and apostrophes", () => {
    expect(niceName("SLOWKING-HOLO")).toBe("Slowking-Holo");
    expect(niceName("NINJASK'S ZORUA")).toBe("Ninjask's Zorua");
  });

  it("leaves a name already in mixed case as it is", () => {
    expect(niceName("2000 #14 Slowking-Holo PSA 7 Neo")).toBe("2000 #14 Slowking-Holo PSA 7 Neo");
  });

  it("applies to the displayed name", () => {
    expect(displayName("MOSS HERON", undefined)).toBe("Moss Heron");
  });
});
