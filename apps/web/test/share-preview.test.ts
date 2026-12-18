import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/font/google", () => ({
  Inter_Tight: () => ({ variable: "sans" }),
  Instrument_Serif: () => ({ variable: "serif" }),
}));
vi.mock("@/server/siteUrl", () => ({ siteUrl: async () => new URL("https://beta.kasor.app") }));
vi.mock("@/server/tokenPack/previewDeps", () => ({
  previewDeps: {
    market: async () => ({ symbol: "BONK", name: "Bonk" }),
    page: async (mint: string) =>
      mint.startsWith("Pub") ? { id: "page-1", revision: 3, draft: { title: "", packs: [] } } : undefined,
    packs: async () => [],
  },
}));

const PUBLIC = join(import.meta.dirname, "../public");
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const PUBLISHED = "PubXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB26";

type Image = { url: string | URL; width?: number; height?: number };
const images = (m: Metadata, key: "openGraph" | "twitter"): Image[] =>
  ([m[key]?.images ?? []].flat() as (string | URL | Image)[]).map((i) =>
    typeof i === "string" || i instanceof URL ? { url: i } : i,
  );

describe("a shared Kasor link's preview", () => {
  it("has an absolute base, so chat apps can fetch the picture", async () => {
    const { metadata } = await import("@/app/layout");
    expect(String(metadata.metadataBase)).toMatch(/^https:\/\//);
  });

  it("shows Kasor's 1200x630 picture, which exists, on every page by default", async () => {
    const { metadata } = await import("@/app/layout");
    const [image] = images(metadata, "openGraph");
    expect(String(image.url)).toBe("/brand/kasor-share.jpg");
    const file = join(PUBLIC, String(image.url));
    expect(existsSync(file)).toBe(true);
    const { width, height, size } = await sharp(file).metadata();
    expect({ width, height }).toEqual({ width: image.width, height: image.height });
    expect(size ?? 0).toBeLessThan(300_000);
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
  });

  it("gives the home its title, description and picture on both card types", async () => {
    const { metadata: home } = await import("@/app/page");
    expect(home.openGraph?.title).toBe("Kasor: rip graded card Packs with your token");
    expect(home.openGraph?.description).toBe(home.description);
    expect(home.twitter?.title).toBe("Kasor: rip graded card Packs with your token");
    expect(images(home, "openGraph")).toHaveLength(1);
    expect(images(home, "twitter")).toHaveLength(1);
  });

  it("shows a token with no published page its own picture too", async () => {
    const { generateMetadata } = await import("@/app/tokens/[mint]/page");
    const token = await generateMetadata({
      params: Promise.resolve({ mint: BONK }),
      searchParams: Promise.resolve({}),
    });
    expect(token.openGraph).toMatchObject({ title: "BONK | Kasor" });
    expect(String(images(token, "openGraph")[0].url)).toBe(`/tokens/${BONK}/share-image?v=0`);
  });

  it("shows a published token's own picture in both card types", async () => {
    const { generateMetadata } = await import("@/app/tokens/[mint]/page");
    const token = await generateMetadata({
      params: Promise.resolve({ mint: PUBLISHED }),
      searchParams: Promise.resolve({}),
    });
    const og = String(images(token, "openGraph")[0].url);
    expect(og).toBe(`/tokens/${PUBLISHED}/share-image?v=3`);
    expect(String(images(token, "twitter")[0].url)).toBe(og);
  });
});
