import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { CATEGORIES, MIXED } from "@/lib/packs";
import { POUCH_PRICES } from "@/lib/pouches";
import { shareArtUrl } from "@/lib/sharePicture";

const PUBLIC = join(import.meta.dirname, "../public");
const ART = join(PUBLIC, "packs/token");
const COPIES = join(PUBLIC, "packs/share");

describe("the Pack art a link preview's picture draws", () => {
  it("has a PNG copy of every Pack's art, because the picture's renderer cannot decode WebP", () => {
    const art = readdirSync(ART).filter((f) => f.endsWith(".webp"));
    expect(art.length).toBeGreaterThan(100);
    const copies = readdirSync(COPIES).sort();
    expect(copies).toEqual(art.map((f) => f.replace(/\.webp$/, ".png")).sort());
  });

  it("was copied from the art as it is now: redrawn art needs its copy made again", () => {
    const made = JSON.parse(
      readFileSync(join(import.meta.dirname, "../scripts/share-pack-art.json"), "utf8"),
    );
    const now = Object.fromEntries(
      readdirSync(ART)
        .filter((f) => f.endsWith(".webp"))
        .sort()
        .map((f) => [
          f,
          createHash("sha256")
            .update(readFileSync(join(ART, f)))
            .digest("hex"),
        ]),
    );
    expect(now, "Run `node scripts/share-pack-art.mjs` in apps/web and commit public/packs/share").toEqual(
      made,
    );
  });

  it("is a real PNG, small enough to fetch on the Worker, with the Pack's proportions", async () => {
    const meta = await sharp(join(COPIES, "onepiece-50.png")).metadata();
    expect(meta).toMatchObject({ format: "png", width: 300, height: 500 });
    expect(meta.hasAlpha).toBe(true);
    for (const file of readdirSync(COPIES))
      expect(statSync(join(COPIES, file)).size, file).toBeLessThan(120_000);
  });

  it.each([...CATEGORIES, MIXED].flatMap((c) => POUCH_PRICES.map((price) => [c.id, price] as const)))(
    "finds the copy for %s $%d",
    (category, price) => {
      const url = shareArtUrl(price, category);
      expect(url).toMatch(/^\/packs\/share\/[a-z]+-\d+\.png$/);
      expect(existsSync(join(PUBLIC, url))).toBe(true);
    },
  );

  it("draws a Pack priced between two Pouches in the cheaper one, as the Pack itself is", () => {
    expect(shareArtUrl(60, "pokemon")).toBe("/packs/share/pokemon-50.png");
    expect(shareArtUrl(25, "no-such-franchise")).toBe("/packs/share/mixed-25.png");
  });
});
