//   pnpm exec tsx scripts/bake-stage-blur.ts      (from apps/web; rewrites public/rip/*-blur.webp)
import { join } from "node:path";
import sharp from "sharp";
import { STAGE_ARTS, STAGE_BLUR } from "../src/lib/rip3d/stage";

const pub = join(import.meta.dirname, "..", "public");
for (const art of Object.values(STAGE_ARTS)) {
  const sigma = (STAGE_BLUR.blur * art.height) / 2;
  for (const part of ["door", "glow"] as const) {
    const [from, to] = [art.sharp[part], art.blurred[part]];
    await sharp(join(pub, from))
      .resize(Math.round(art.width / 2), Math.round(art.height / 2), { fit: "fill" })
      .blur(sigma)
      .linear(STAGE_BLUR.brightness, 0)
      .webp({ quality: 82 })
      .toFile(join(pub, to));
    console.log(to);
  }
}
