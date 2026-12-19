import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { CATEGORIES, type Pack } from "@/lib/packs";
import type { PreviewDeps } from "@/server/tokenPack/previewFacts";
import { renderSharePicture } from "@/server/tokenPack/sharePicture";

const MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const LOGO_URL = "https://coin-images.coingecko.com/coins/images/33566/large/dogwifhat.jpg";
const PUBLIC = join(import.meta.dirname, "../public");

const pack = (code: string, price: number, category: string, name: string) =>
  ({ code, price, name, category: CATEGORIES.find((c) => c.id === category) }) as Pack;
const ONEPIECE_50 = pack("onepiece_50", 50, "onepiece", "One Piece Fair Wind");

function deps(over: Partial<PreviewDeps> = {}): PreviewDeps {
  return {
    market: async () => ({ symbol: "WIF", name: "dogwifhat", image: LOGO_URL }),
    page: async () => undefined,
    packs: async () => [ONEPIECE_50],
    ...over,
  };
}

/** The logo is a PNG of the WIF fixture, served as a .jpg like CoinGecko does; the Pack art is read from public/. */
async function files(url: string) {
  if (url === LOGO_URL) return new Response(readFileSync(join(PUBLIC, "dev/token-logos/wif.png")));
  return new Response(readFileSync(join(PUBLIC, url)));
}
const render = (over: Partial<Parameters<typeof renderSharePicture>[0]> = {}, d = deps(), fetcher = files) =>
  renderSharePicture({ mint: MINT, v: "0", ...over }, d, fetcher);

async function pixels(response: Response) {
  const bytes = Buffer.from(await response.arrayBuffer());
  const image = sharp(bytes);
  return { meta: await image.metadata(), raw: await image.raw().toBuffer(), bytes };
}

describe("the link preview's picture, served", () => {
  it.each([
    ["a token page", undefined],
    ["a ?pack= link", "onepiece_50"],
  ])("is a 1200 by 630 JPEG under 300 KB for %s, small enough for WhatsApp to show", async (_, pack) => {
    const response = await render(pack ? { pack } : {});
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    const { meta, bytes } = await pixels(response);
    expect(meta).toMatchObject({ format: "jpeg", width: 1200, height: 630 });
    expect(bytes.length).toBeLessThan(300_000);
  });

  it("asks for the Pack's PNG art and the token's logo, and nothing else", async () => {
    const asked: string[] = [];
    await render({ pack: "onepiece_50" }, deps(), async (url) => {
      asked.push(url);
      return files(url);
    });
    expect(asked.sort()).toEqual([LOGO_URL, "/packs/share/onepiece-50.png"].sort());
  });

  it("draws the fallback, a different picture, when asked", async () => {
    const [real, fallback] = await Promise.all([render(), render({ fallback: true })]);
    expect(fallback.status).toBe(200);
    const [a, b] = await Promise.all([pixels(real), pixels(fallback)]);
    expect(b.meta).toMatchObject({ width: 1200, height: 630 });
    expect(a.raw.subarray(0, 4_000_000).toString("base64")).not.toBe(
      b.raw.subarray(0, 4_000_000).toString("base64"),
    );
  });

  it("is a picture, not a failure, when the logo cannot be loaded", async () => {
    const response = await render({ pack: "onepiece_50" }, deps(), async (url) => {
      if (url === LOGO_URL) throw new TypeError("fetch failed");
      return files(url);
    });
    expect(response.status).toBe(200);
    expect((await pixels(response)).meta).toMatchObject({ format: "jpeg", width: 1200, height: 630 });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("is a picture when the logo is a WebP the renderer cannot decode", async () => {
    const webp = new Response(readFileSync(join(PUBLIC, "packs/token/onepiece-50.webp")));
    const response = await render({}, deps(), async (url) => (url === LOGO_URL ? webp : files(url)));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("is a picture when the Pack's art cannot be loaded", async () => {
    const response = await render({}, deps(), async (url) =>
      url.startsWith("/packs/") ? new Response(null, { status: 404 }) : files(url),
    );
    expect(response.status).toBe(200);
  });

  it("is Kasor's own picture for a token it cannot read, and does not keep it long", async () => {
    const response = await render({}, deps({ market: async () => undefined }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("is a picture even when the Packs cannot be read, and is not kept", async () => {
    const response = await render({}, deps({ packs: async () => [] }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    [
      "the token cannot be read",
      deps({
        market: async () => {
          throw new Error("CoinGecko is down");
        },
      }),
      files,
    ],
    [
      "the market read fails but the owner named the page",
      deps({
        market: async () => undefined,
        page: async () =>
          ({
            id: "d".repeat(32),
            revision: 1,
            draft: { mint: MINT, title: "Wif Club", color: "", packs: [] },
          }) as never,
      }),
      files,
    ],
    ["the Packs cannot be read", deps({ packs: async () => [] }), files],
    [
      "the Pack's art cannot be loaded",
      deps(),
      async (url: string) => (url.startsWith("/packs/") ? new Response(null, { status: 404 }) : files(url)),
    ],
    [
      "the logo cannot be loaded",
      deps(),
      async (url: string) => (url === LOGO_URL ? new Response(null, { status: 500 }) : files(url)),
    ],
  ])("is not kept when %s", async (_, d, fetcher) => {
    const response = await render({ pack: "onepiece_50" }, d, fetcher);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("keeps a whole picture for a day: its address names the page's revision and the Pack", async () => {
    expect((await render({ pack: "onepiece_50" })).headers.get("cache-control")).toBe(
      "public, max-age=86400",
    );
  });

  it("is not kept when the link's Pack is not on the page: it draws another Pack than its address names", async () => {
    const response = await render({ pack: "pokemon_25" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["names a revision the page is not at", "7"],
    ["names no revision", undefined],
  ])("is not kept when its address %s, so a later revision's address is never filled early", async (_, v) => {
    const page = async () =>
      ({
        id: "d".repeat(32),
        revision: 6,
        draft: { mint: MINT, title: "Wif Club", color: "", packs: ["onepiece_50"] },
      }) as never;
    const response = await render({ pack: "onepiece_50", v }, deps({ page }));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const current = await render({ pack: "onepiece_50", v: "6" }, deps({ page }));
    expect(current.headers.get("cache-control")).toBe("public, max-age=86400");
  });

  it("refuses, and is not kept, when the page cannot be read, so it is not drawn as a page-less token", async () => {
    const response = await render(
      {},
      deps({
        page: async () => {
          throw new Error("Token page temporarily unavailable");
        },
      }),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses an address that is not a token", async () => {
    const fetcher = vi.fn(files);
    const response = await renderSharePicture({ mint: "not-a-mint" }, deps(), fetcher);
    expect(response.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
