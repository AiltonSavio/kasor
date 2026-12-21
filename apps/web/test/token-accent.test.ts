import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { POUCH_PRICES, pouchFor } from "@/lib/pouches";
import { KASOR_GOLD, logoAccent } from "@/lib/tokenAccent";

type Rgba = [number, number, number, number];

/** A 16x16 logo: `fill` everywhere, `spots` pixels by index, the four corners transparent as on a round logo. */
function logo(fill: Rgba, spots: Record<number, Rgba> = {}) {
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < 256; i++) data.set(spots[i] ?? fill, i * 4);
  for (const corner of [0, 15, 240, 255]) data.set([255, 0, 0, 0], corner * 4);
  return data;
}

describe("a token page's accent from its logo", () => {
  it("is the logo's orange, with black ink, for an orange logo", () => {
    expect(logoAccent(logo([247, 147, 26, 255]))).toMatchObject({
      accent: "#f7931a",
      ink: "#000000",
      fromLogo: true,
    });
  });

  it("is the colour most of the logo is, not a few vivid pixels in it", () => {
    const blue: Rgba = [0, 0, 255, 255];
    const white: Rgba = [255, 255, 255, 255];
    const accent = logoAccent(
      logo([247, 147, 26, 255], { 20: blue, 21: blue, 22: blue, 100: white, 101: white }),
    );
    expect(accent.accent).toBe("#f7931a");
  });

  it("reads past the logo's white background to its colour", () => {
    const blue: Rgba = [37, 99, 235, 255];
    const spots: Record<number, Rgba> = {};
    for (let i = 64; i < 140; i++) spots[i] = blue;
    expect(logoAccent(logo([255, 255, 255, 255], spots))).toMatchObject({
      accent: "#2563eb",
      ink: "#ffffff",
      fromLogo: true,
    });
  });

  it("lightens a blue only where it is words on the page, so Copy link reads 4.5:1", () => {
    const { accent, text } = logoAccent(logo([37, 99, 235, 255]));
    expect(accent).toBe("#2563eb");
    expect(text).not.toBe(accent);
    expect(contrast(text, "#07090c")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, "#07090c")).toBeLessThan(5.5);
  });

  it("keeps an orange that already reads on the page as its own words' colour", () => {
    expect(logoAccent(logo([247, 147, 26, 255])).text).toBe("#f7931a");
  });

  const GOLD = { accent: KASOR_GOLD, ink: "#000000", text: KASOR_GOLD, fromLogo: false };
  it.each<[string, Uint8ClampedArray]>([
    [
      "near-black, a dark grey glyph on black",
      logo([8, 8, 10, 255], { 40: [60, 60, 64, 255], 41: [60, 60, 64, 255] }),
    ],
    ["near-white, a pale grey glyph on white", logo([250, 250, 252, 255], { 40: [215, 218, 224, 255] })],
    ["grey", logo([128, 128, 128, 255])],
    ["a navy too dark to see on the page", logo([16, 22, 70, 255])],
    ["a pastel too pale to stand out", logo([246, 214, 220, 255])],
    ["a pale pink, white with a blush", logo([255, 208, 208, 255])],
    ["a pale lilac", logo([232, 208, 255, 255])],
    ["white with one tinted pixel", logo([255, 255, 255, 255], { 40: [255, 214, 214, 255] })],
    [
      "near-black with two red pixels",
      logo([8, 8, 10, 255], { 40: [200, 30, 30, 255], 41: [200, 30, 30, 255] }),
    ],
    ["fully transparent", logo([0, 0, 0, 0])],
    ["empty", new Uint8ClampedArray(0)],
  ])("falls back to Kasor's gold for a logo that is %s", (_, pixels) => {
    expect(logoAccent(pixels)).toEqual(GOLD);
  });

  it("gives every accent from a logo ink with at least 4.5:1 contrast", () => {
    for (let r = 0; r < 256; r += 51)
      for (let g = 0; g < 256; g += 51)
        for (let b = 0; b < 256; b += 51) {
          const { accent, ink, text } = logoAccent(logo([r, g, b, 255]));
          expect(contrast(accent, ink), `${accent} on ${ink}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(text, "#07090c"), `${text} on the page`).toBeGreaterThanOrEqual(4.5);
        }
  });
});

function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

it("keeps Multiplayer games readable at the strongest tint of every Pack", () => {
  const css = readFileSync("src/components/tokens/mint-store.css", "utf8");
  const ink = css.match(/\.play-together \.split-card-line\s*\{\s*color: (#[a-f0-9]{6})/)?.[1];
  const opacity = Number(css.match(/\.play-together \.split-card-light\s*\{\s*opacity: ([0-9.]+)/)?.[1] ?? 1);
  expect(ink).toBeDefined();
  for (const price of POUCH_PRICES) {
    const { accent } = pouchFor(price);
    const background =
      "#" +
      [7, 9, 12]
        .map((ground, i) => {
          const channel = Number.parseInt(accent.slice(1 + 2 * i, 3 + 2 * i), 16);
          const base = ground * 0.86 + channel * 0.14;
          return Math.round(base + (channel - base) * 0.5 * opacity)
            .toString(16)
            .padStart(2, "0");
        })
        .join("");
    expect(contrast(ink ?? "", background), accent).toBeGreaterThanOrEqual(4.5);
  }
});
