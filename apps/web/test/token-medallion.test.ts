import { join } from "node:path";
import sharp from "sharp";
import { expect, it } from "vitest";
import { drawLogoDisc } from "@/lib/packFace";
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

it("cuts a logo round on the foil well, its middle square filling the disc at any size or place", () => {
  const calls: { name: string; args: unknown[] }[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get: (_t, name: string) =>
      name === "createRadialGradient"
        ? () => ({ addColorStop: (...args: unknown[]) => calls.push({ name: "stop", args }) })
        : (...args: unknown[]) => calls.push({ name, args }),
    set: () => true,
  });
  // A wide logo: its middle square is taken, so it is not squashed.
  const logo = { naturalWidth: 300, naturalHeight: 200 } as HTMLImageElement;
  drawLogoDisc(ctx, logo, { cx: 192, cy: 260, r: 82 });
  expect(calls.find((c) => c.name === "arc")?.args.slice(0, 3)).toEqual([192, 260, 82]);
  expect(calls.filter((c) => c.name === "stop").map((c) => c.args[1])).toEqual([
    MEDALLION.well.light,
    MEDALLION.well.shade,
  ]);
  const order = calls.map((c) => c.name);
  expect(order.indexOf("clip")).toBeLessThan(order.indexOf("drawImage"));
  expect(calls.find((c) => c.name === "drawImage")?.args).toEqual([
    logo,
    50,
    0,
    200,
    200,
    110,
    178,
    164,
    164,
  ]);
  expect(order.at(-1)).toBe("restore");
});
