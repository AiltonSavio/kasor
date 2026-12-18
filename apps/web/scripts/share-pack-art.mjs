// @ts-check
// Makes the PNG copies of the Pack art that a link preview's picture draws (public/packs/share). The picture's renderer
// cannot decode WebP, and the Worker has no image library to convert it. Run after a Pack's art changes:
//   node scripts/share-pack-art.mjs
import { mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "../public/packs");
await mkdir(join(root, "share"), { recursive: true });
for (const file of (await readdir(join(root, "token"))).filter((f) => f.endsWith(".webp"))) {
  await sharp(join(root, "token", file))
    .resize(300, 500)
    .png({ palette: true, quality: 70, colours: 128, compressionLevel: 9, effort: 10 })
    .toFile(join(root, "share", file.replace(/\.webp$/, ".png")));
}
