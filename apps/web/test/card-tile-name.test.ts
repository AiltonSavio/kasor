// Ticket 77: a Card in the split screen's Pay with strip reads as its name and grade, without the year and set number.
import { describe, expect, it } from "vitest";
import { tileName } from "../src/lib/cardName";

describe("a Card's name on a small tile", () => {
  it.each([
    ["2021 #183 Fa / Blissey V PSA 9", { name: "Fa / Blissey V", grade: "PSA 9" }],
    ["2025 #086 Yamper PSA 10", { name: "Yamper", grade: "PSA 10" }],
    ["2024 #CPABM BRADEN MONTGOMERY PSA 9", { name: "Braden Montgomery", grade: "PSA 9" }],
    ["2023 #080 Slowbro CGC 9.5", { name: "Slowbro", grade: "CGC 9.5" }],
    ["2024 #089 Drapion V CGC 9 Shadow", { name: "Drapion V Shadow", grade: "CGC 9" }],
    ["2025 #086 Yamper PSA 10 Japanese", { name: "Yamper Japanese", grade: "PSA 10" }],
    ["2011 #113 Full Art/Reshiram PSA", { name: "Full Art/Reshiram PSA" }],
  ])("%s", (raw, expected) => {
    expect(tileName(raw)).toEqual(expected);
  });

  it("keeps a name it cannot read whole", () => {
    expect(tileName("Mystery slab")).toEqual({ name: "Mystery slab" });
  });
});
