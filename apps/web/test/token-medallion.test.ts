import { join } from "node:path";
import sharp from "sharp";
import { expect, it } from "vitest";
import { MEDALLION } from "@/lib/tokenMedallion";

it("the ring's art has the hole and edge the medallion's geometry says, so the logo meets it with no gap", async () => {
  const file = join(__dirname, "..", "public", MEDALLION.ringArt);
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const unit = info.width / (2 * MEDALLION.outerRadius);
  const alphaAt = (r: number, angle: number) => {
    const x = Math.round(info.width / 2 + r * unit * Math.cos(angle));
    const y = Math.round(info.height / 2 + r * unit * Math.sin(angle));
    return data[(y * info.width + x) * 4 + 3] ?? 0;
  };
  for (let a = 0; a < 2 * Math.PI; a += Math.PI / 12) {
    expect(alphaAt(MEDALLION.innerRadius - 1, a), "the hole is clear").toBeLessThan(16);
    expect(alphaAt(MEDALLION.logoRadius, a), "the ring covers the logo's cut edge").toBeGreaterThan(240);
    expect(alphaAt(MEDALLION.outerRadius - 1, a), "the ring reaches the seal's edge").toBeGreaterThan(240);
  }
  expect(info.width).toBe(info.height);
});
