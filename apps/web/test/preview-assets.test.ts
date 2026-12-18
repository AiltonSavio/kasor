import { describe, expect, it } from "vitest";
import { pictureAsset } from "@/server/previewAssets";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
const answer = (bytes: BodyInit, init?: ResponseInit) => async () => new Response(bytes, init);

describe("an image the picture draws", () => {
  it("is a data address for a PNG, whatever the server calls it", async () => {
    const got = await pictureAsset(
      "https://coin-images.coingecko.com/a.png",
      answer(PNG, { headers: { "content-type": "text/plain" } }),
    );
    expect(got).toBe(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`);
  });

  it("is a data address for a JPEG", async () => {
    expect(await pictureAsset("https://coin-images.coingecko.com/a.jpg", answer(JPEG))).toBe(
      `data:image/jpeg;base64,${Buffer.from(JPEG).toString("base64")}`,
    );
  });

  it.each([
    ["a WebP, which the renderer cannot decode", answer(WEBP, { headers: { "content-type": "image/webp" } })],
    ["a page that is not an image", answer("<html>not found</html>")],
    ["a refusal", answer(PNG, { status: 404 })],
    ["a server error", answer(PNG, { status: 503 })],
    ["an empty answer", answer(new Uint8Array())],
    [
      "a request that fails",
      async () => {
        throw new TypeError("fetch failed");
      },
    ],
  ])("is nothing for %s", async (_, fetcher) => {
    expect(await pictureAsset("https://coin-images.coingecko.com/a.png", fetcher)).toBeUndefined();
  });

  it("is nothing when the image is too big to draw", async () => {
    const big = new Uint8Array(2_000_000);
    big.set(PNG);
    expect(await pictureAsset("https://coin-images.coingecko.com/a.png", answer(big))).toBeUndefined();
  });

  it("is nothing when the server is too slow, instead of holding the picture", async () => {
    const hang = () => new Promise<Response>(() => {});
    expect(await pictureAsset("https://coin-images.coingecko.com/a.png", hang, 20)).toBeUndefined();
  });
});
