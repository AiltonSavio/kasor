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
  renderSharePicture({ mint: MINT, ...over }, d, fetcher);

async function pixels(response: Response) {
  const png = Buffer.from(await response.arrayBuffer());
  const image = sharp(png);
  return { meta: await image.metadata(), raw: await image.raw().toBuffer(), png };
}

describe("the link preview's picture, served", () => {
  it("is a 1200 by 630 PNG for the token and its Pack", async () => {
    const response = await render({ pack: "onepiece_50" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    const { meta } = await pixels(response);
    expect(meta).toMatchObject({ format: "png", width: 1200, height: 630 });
  });

  it("asks for the Pack's PNG art and the token's logo, and nothing else", async () => {
    const asked: string[] = [];
    await render({ pack: "onepiece_50" }, deps(), async (url) => {
      asked.push(url);
      return files(url);
    });
    expect(asked.sort()).toEqual([LOGO_URL, "/packs/share/onepiece-50.png"].sort());
  });

  it.each(["hero", "seal", "logo", "fallback"] as const)("draws the %s layout", async (layout) => {
    const response = await render({ layout });
    expect(response.status).toBe(200);
    expect((await pixels(response)).meta).toMatchObject({ width: 1200, height: 630 });
  });

  it("draws the four layouts differently", async () => {
    const drawn = await Promise.all(
      (["hero", "seal", "logo", "fallback"] as const).map(async (layout) =>
        (await pixels(await render({ layout }))).raw.subarray(0, 4_000_000).toString("base64"),
      ),
    );
    expect(new Set(drawn).size).toBe(4);
  });

  it("is a picture, not a failure, when the logo cannot be loaded", async () => {
    const response = await render({ pack: "onepiece_50" }, deps(), async (url) => {
      if (url === LOGO_URL) throw new TypeError("fetch failed");
      return files(url);
    });
    expect(response.status).toBe(200);
    expect((await pixels(response)).meta).toMatchObject({ format: "png", width: 1200, height: 630 });
    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
  });

  it("is a picture when the logo is a WebP the renderer cannot decode", async () => {
    const webp = new Response(readFileSync(join(PUBLIC, "packs/token/onepiece-50.webp")));
    const response = await render({}, deps(), async (url) => (url === LOGO_URL ? webp : files(url)));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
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
    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
  });

  it("is a picture even when the Packs cannot be read", async () => {
    expect((await render({}, deps({ packs: async () => [] }))).status).toBe(200);
  });

  it("keeps a whole picture for an hour: its address names the page's revision and the Pack", async () => {
    expect((await render({ pack: "onepiece_50" })).headers.get("cache-control")).toBe("public, max-age=3600");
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
