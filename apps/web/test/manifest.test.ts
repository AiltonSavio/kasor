import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import manifest from "../src/app/manifest";

describe("the web app manifest", () => {
  const m = manifest();

  it("names Kasor, runs standalone on the page's near-black", () => {
    expect(m.name).toBe("Kasor");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBe("#07090C");
    expect(m.background_color).toBe("#07090C");
  });

  it("names only icons that exist, at the size they say", () => {
    expect(m.icons?.length).toBeGreaterThan(0);
    for (const icon of m.icons ?? []) {
      const file = join(__dirname, "..", "public", icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      if (icon.type === "image/png") {
        // a PNG's width and height are the two big-endian words after its IHDR tag
        const head = readFileSync(file).subarray(16, 24);
        expect(`${head.readUInt32BE(0)}x${head.readUInt32BE(4)}`, icon.src).toBe(icon.sizes);
      }
    }
  });
});
