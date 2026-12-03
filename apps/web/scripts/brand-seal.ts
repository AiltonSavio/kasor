/**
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
