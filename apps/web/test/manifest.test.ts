import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

const PUBLIC = join(import.meta.dirname, "../public");

describe("the web app manifest", () => {
  const m = manifest();

  it("names Kasor, runs standalone on the page's near-black", () => {
    expect(m.name).toBe("Kasor");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBe("#07090C");
    expect(m.background_color).toBe("#07090C");
  });

  it("has a description and phone screenshots, so the install prompt shows them", () => {
    expect(m.description?.length).toBeGreaterThan(20);
    expect(m.screenshots?.filter((s) => s.form_factor === "narrow").length).toBeGreaterThan(0);
  });

  it("names only files that exist at the sizes it states", async () => {
    for (const image of [...(m.icons ?? []), ...(m.screenshots ?? [])]) {
      expect(existsSync(join(PUBLIC, image.src)), image.src).toBe(true);
      if (image.sizes === "any") continue;
      const { width, height } = await sharp(join(PUBLIC, image.src)).metadata();
      expect(`${width}x${height}`, image.src).toBe(image.sizes);
    }
  });

  it("keeps screenshots inside the shape Chrome accepts (320 to 3840 px, long side at most 2.3 times the short)", () => {
    for (const shot of m.screenshots ?? []) {
      const [w = 0, h = 0] = (shot.sizes ?? "").split("x").map(Number);
      expect(Math.min(w, h), shot.src).toBeGreaterThanOrEqual(320);
      expect(Math.max(w, h), shot.src).toBeLessThanOrEqual(3840);
      expect(Math.max(w, h) / Math.min(w, h), shot.src).toBeLessThanOrEqual(2.3);
    }
  });

  it("has a maskable icon for Android's home screen", () => {
    expect(m.icons?.some((icon) => icon.purpose === "maskable" && icon.sizes === "512x512")).toBe(true);
  });
});
