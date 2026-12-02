/**
 * Writes the Kasor seal's files from `src/lib/seal.ts`, so the SVGs and icons cannot drift from the geometry the app draws:
 * public/brand/kasor-seal*.svg, src/app/icon.svg (the favicon), src/app/apple-icon.png (180 px) and
 * public/brand/kasor-seal-192.png / -512.png, and the maskable public/brand/kasor-seal-maskable-192.png / -512.png.
 * The PNGs are rasterised with `rsvg-convert` (librsvg), which must be on PATH.
 *
 * Run from apps/web: `npx tsx scripts/brand-seal.ts`
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BRAND_FILES, sealTileSvg } from "../src/lib/seal";

const root = join(import.meta.dirname, "..");
mkdirSync(join(root, "public/brand"), { recursive: true });
for (const [path, svg] of Object.entries(BRAND_FILES)) writeFileSync(join(root, path), svg);

// The icons a home screen shows are square and opaque: the seal on the page's near-black, with room around it.
const scratch = mkdtempSync(join(tmpdir(), "kasor-seal-"));
const tile = join(scratch, "tile.svg");
const maskable = join(scratch, "maskable.svg");
writeFileSync(tile, sealTileSvg());
writeFileSync(maskable, sealTileSvg(16));
const pngs = [
  [tile, "src/app/apple-icon.png", 180],
  [tile, "public/brand/kasor-seal-192.png", 192],
  [tile, "public/brand/kasor-seal-512.png", 512],
  [maskable, "public/brand/kasor-seal-maskable-192.png", 192],
  [maskable, "public/brand/kasor-seal-maskable-512.png", 512],
] as const;
for (const [svg, path, size] of pngs) {
  execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size), svg, "-o", join(root, path)]);
}
rmSync(scratch, { recursive: true });
console.log(`wrote ${Object.keys(BRAND_FILES).length} SVGs and ${pngs.length} PNGs`);
