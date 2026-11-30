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
    expect(displayName("2025 #193 Kyle Schwarber PSA 9 Topps Heritage", undefined)).toBe(
      "2025 #193 Kyle Schwarber PSA 9 Topps Heritage",
    );
    expect(displayName("2025 #020 We Are! PSA 9", "something else entirely")).toBe("2025 #020 We Are! PSA 9");
  });
  it("keeps a 32-character name whole when the full name does not continue it, or is missing", () => {
    expect(displayName("2024 #CPABM BRADEN MONTGOMERY PS", "2019 Other Card PSA 10")).toBe(
      "2024 #CPABM Braden Montgomery PS",
    );
    expect(displayName("2024 #CPABM BRADEN MONTGOMERY PS", "")).toBe("2024 #CPABM Braden Montgomery PS");
    expect(displayName("1999 #2 Blastoise-Holo PSA 8 Gam", undefined)).toBe(
      "1999 #2 Blastoise-Holo PSA 8 Gam",
    );
  });
  it("shows Collector Crypt's full name when it continues a 32-character one", () => {
    expect(displayName("1999 #2 Blastoise-Holo PSA 8 Gam", "1999 #2 Blastoise-Holo PSA 8 Game")).toBe(
      "1999 #2 Blastoise-Holo PSA 8 Game",
    );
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

describe("every shown Card name goes through one helper", () => {
  it("does not call niceName outside the helper and the receipt's short name", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && readFileSync(p, "utf8").includes("niceName(")) found.push(p);
      }
    };
    walk(join(__dirname, "../src"));
    const names = found.map((p) => p.split("/src/")[1]).sort();
    expect(names, "Show a Card's name with displayName(onChain, fullName) from lib/cardName").toEqual([
      "lib/cardName.ts",
      "lib/receiptText.ts",
    ]);
  });
});
