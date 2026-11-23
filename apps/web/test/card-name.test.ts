import { describe, expect, it } from "vitest";
import { displayName } from "../src/lib/cardName";

describe("the Card's name", () => {
  const full = "2024 #CPABM Braden Montgomery PSA 9 Bowman Draft S/E Chrome Prospect Autographs";
  it("uses Collector Crypt's full name when the on-chain name was cut at 32 characters", () => {
    expect(displayName("2024 #CPABM BRADEN MONTGOMERY PS", full)).toBe(full);
  });
  it("keeps the on-chain name when it is not cut", () => {
    expect(displayName("2023 #243 Pachirisu PSA 10 Japan", undefined)).toBe(
      "2023 #243 Pachirisu PSA 10 Japan",
    );
    expect(displayName("2025 #020 We Are! PSA 9", "something else entirely")).toBe("2025 #020 We Are! PSA 9");
  });
  it("keeps it when the full name does not continue the on-chain one", () => {
    expect(displayName("2024 #CPABM BRADEN MONTGOMERY PS", "2019 Other Card PSA 10")).toBe(
      "2024 #CPABM Braden Montgomery PS",
    );
  });
  it("keeps it when there is no full name", () => {
    expect(displayName("2024 #CPABM BRADEN MONTGOMERY PS", "")).toBe("2024 #CPABM Braden Montgomery PS");
  });
});

describe("the title's size steps down for long names", () => {
  it("is large for a short name, medium for a long one and small for a very long one", async () => {
    const { titleSize } = await import("../src/lib/cardName");
    expect(titleSize("Jung Hoo Lee")).toBe("large");
    expect(titleSize("2023 #243 Pachirisu PSA 10 Japan")).toBe("large");
    expect(titleSize("2025 #193 Kyle Schwarber/Marcell Ozuna PSA 9")).toBe("medium");
    expect(
      titleSize("2025 #193 Kyle Schwarber/Marcell Ozuna/Shohei Ohtani PSA 9 Topps Heritage Chrome Strokes"),
    ).toBe("small");
  });
});
