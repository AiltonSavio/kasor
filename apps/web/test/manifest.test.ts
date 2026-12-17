import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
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

  it("draws every icon on the page's near-black, never on a transparent ground a launcher fills with white", async () => {
    for (const icon of m.icons ?? []) {
      const { data, info } = await sharp(join(PUBLIC, icon.src))
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const [r, g, b, a] = data.subarray(0, 4);
      expect({ r, g, b, a }, icon.src).toEqual({ r: 0x07, g: 0x09, b: 0x0c, a: 255 });
      expect(info.channels).toBe(4);
    }
  });

  it("has a maskable icon for Android's home screen", () => {
    expect(m.icons?.some((icon) => icon.purpose === "maskable" && icon.sizes === "512x512")).toBe(true);
  });
});

it.each(["devnet", "mainnet"] as const)(
  "the %s install screenshots and labels show only available choices",
  async (network) => {
    vi.stubEnv("NEXT_PUBLIC_NETWORK", network);
    vi.resetModules();
    try {
      const { default: read } = await import("@/app/manifest");
      const { screenshots = [] } = read();
      expect(screenshots.map((s) => s.src)).toEqual(
        network === "mainnet"
          ? [
              "/install/mainnet/packs-phone.webp",
              "/install/mainnet/pack-phone.webp",
              "/install/mainnet/packs-wide.webp",
            ]
          : [
              "/install/packs-phone.webp",
              "/install/pack-phone.webp",
              "/install/split-phone.webp",
              "/install/packs-wide.webp",
            ],
      );
      if (network === "mainnet") expect(JSON.stringify(read())).not.toMatch(/borrow|split/i);
      for (const shot of screenshots) {
        const { width, height } = await sharp(join(PUBLIC, shot.src)).metadata();
        expect(`${width}x${height}`, shot.src).toBe(shot.sizes);
      }
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  },
);
