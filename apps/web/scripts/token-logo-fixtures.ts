/**
 * Writes the token logos the fixtures draw (public/dev/token-logos). The Pack's mark is checked against a busy square
 * photo-like logo, a flat round one with transparent corners and a glyph on a transparent ground; the page's accent
 * against an orange, a blue, a near-black and a near-white logo. Run with `pnpm exec tsx`.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const SIZE = 128;

const LOGOS: Record<string, string> = {
  square: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fb7e8"/><stop offset="1" stop-color="#f3d9a4"/></linearGradient></defs>
    <rect width="128" height="128" fill="url(#sky)"/>
    <rect y="92" width="128" height="36" fill="#3f6b2a"/>
    <circle cx="64" cy="64" r="34" fill="#8a5a33"/>
    <circle cx="64" cy="72" r="22" fill="#e7b98c"/>
    <circle cx="52" cy="58" r="6" fill="#fff"/><circle cx="76" cy="58" r="6" fill="#fff"/>
    <circle cx="53" cy="59" r="3" fill="#111"/><circle cx="77" cy="59" r="3" fill="#111"/>
    <path d="M54 80q10 8 20 0" stroke="#5a2a14" stroke-width="3" fill="none"/>
    <circle cx="28" cy="66" r="10" fill="#8a5a33"/><circle cx="100" cy="66" r="10" fill="#8a5a33"/>
    <rect x="6" y="8" width="30" height="12" rx="3" fill="#d23b3b"/><text x="10" y="18" font-size="10" font-family="sans-serif" fill="#fff">PUNCH</text>
  </svg>`,
  round: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <circle cx="64" cy="64" r="64" fill="#f28c28"/>
    <path fill="#fff" d="M46 30h26a20 20 0 0 1 0 40H58v28H46z M58 42v16h13a8 8 0 0 0 0-16z"/>
  </svg>`,
  transparent: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <path fill="#6d3fd1" d="M72 8 28 74h30l-6 46 48-70H68z"/>
  </svg>`,
  orange: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <circle cx="64" cy="64" r="64" fill="#f7931a"/>
    <circle cx="64" cy="70" r="34" fill="#fbd38d"/>
    <circle cx="52" cy="62" r="5" fill="#3b2410"/><circle cx="76" cy="62" r="5" fill="#3b2410"/>
    <path d="M50 82q14 10 28 0" stroke="#3b2410" stroke-width="4" fill="none"/>
  </svg>`,
  blue: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <circle cx="64" cy="64" r="64" fill="#2563eb"/>
    <path fill="#fff" d="M14 78q20-26 44-8t56-6v18q-30 14-56 0t-44 8z"/>
  </svg>`,
  black: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <circle cx="64" cy="64" r="64" fill="#0a0a0c"/>
    <path fill="#3c3c42" d="M64 24 96 52 64 104 32 52z"/>
  </svg>`,
  white: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <circle cx="64" cy="64" r="64" fill="#fafafc"/>
    <path stroke="#d4d8e0" stroke-width="8" stroke-linecap="round" d="M64 28v72M33 46l62 36M33 82l62-36"/>
  </svg>`,
};

const dir = join(import.meta.dirname, "..", "public", "dev", "token-logos");
mkdirSync(dir, { recursive: true });
for (const [name, svg] of Object.entries(LOGOS)) {
  await sharp(Buffer.from(svg))
    .resize(SIZE, SIZE)
    .png()
    .toFile(join(dir, `${name}.png`));
  console.log(join(dir, `${name}.png`));
}
