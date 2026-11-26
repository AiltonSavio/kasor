import { describe, expect, it } from "vitest";
import { ripDetails } from "@/lib/ripDetails";

describe("the details the rip shows come only from what is known", () => {
  it("shows year, condition and rarity in that order when all are known", () => {
    expect(
      ripDetails(
        [
          { label: "Year", value: "2026" },
          { label: "Grade", value: "PSA 10" },
        ],
        "Epic",
      ),
    ).toEqual([
      { label: "Year", value: "2026" },
      { label: "Condition", value: "PSA 10" },
      { label: "Rarity", value: "Epic", tier: "epic" },
    ]);
  });
  it("leaves out whatever is missing and invents nothing", () => {
    expect(ripDetails([], undefined)).toEqual([]);
    expect(ripDetails([{ label: "Set", value: "x" }], "Common")).toEqual([
      { label: "Rarity", value: "Common", tier: "common" },
    ]);
    expect(ripDetails([], "Mythic")).toEqual([{ label: "Rarity", value: "Mythic" }]);
  });
});
