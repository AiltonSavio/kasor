// @ts-check
// Makes the PNG copies of the Pack art that a link preview's picture draws (public/packs/share). The picture's renderer
// cannot decode WebP, and the Worker has no image library to convert it. Run after a Pack's art changes:
//   node scripts/share-pack-art.mjs
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = join(dirname(fileURLToPath(import.meta.url)), "../public/packs");
await mkdir(join(root, "share"), { recursive: true });
/** Each art's hash when its copy was made: test/share-pack-art.test.ts fails on art redrawn since. */
/** @type {Record<string, string>} */
const made = {};
for (const file of (await readdir(join(root, "token"))).filter((f) => f.endsWith(".webp")).sort()) {
  made[file] = createHash("sha256")
    .update(await readFile(join(root, "token", file)))
    .digest("hex");
  await sharp(join(root, "token", file))
    .resize(300, 500)
    .png({ palette: true, quality: 70, colours: 128, compressionLevel: 9, effort: 10 })
    .toFile(join(root, "share", file.replace(/\.webp$/, ".png")));
}
await writeFile(
  join(dirname(fileURLToPath(import.meta.url)), "share-pack-art.json"),
  `${JSON.stringify(made, null, 2)}\n`,
);
