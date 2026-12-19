import { describe, expect, it } from "vitest";
import { createCoinGecko } from "@/server/coingecko";
import { createLimiter } from "@/server/limiter";
import { createAppearanceRoute } from "@/server/tokenPack/appearance";

const GREED = "B8iB88kKJvwjba3fAqFA6dX4WTLRHvguJw7HCKCpump";
const request = (mint = GREED) =>
  new Request(`https://kasor.test/api/tokens/appearance?mint=${encodeURIComponent(mint)}`, {
    headers: { "x-forwarded-for": "1.2.3.4" },
  });

describe("GET /api/tokens/appearance", () => {
  it("returns the listing's name, ticker and image for a listed token with no price", async () => {
    const cg = createCoinGecko({
      keys: { pro: "pro-key" },
      fetch: (async () =>
        Response.json({
          data: [
            {
              attributes: {
                address: GREED,
                name: "Pot Of Greed",
                symbol: "GREED",
                image_url: "https://coin-images.coingecko.com/coins/images/999/large/greed.png",
                price_usd: null,
              },
            },
          ],
        })) as typeof fetch,
    });
    let metaCalls = 0;
    const GET = createAppearanceRoute({
      coingecko: () => cg,
      metadata: {
        read: async () => {
          metaCalls++;
          return undefined;
        },
      },
      limiter: createLimiter({ windowMs: 60_000, max: 10 }),
    });
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      name: "Pot Of Greed",
      symbol: "GREED",
      image: "https://coin-images.coingecko.com/coins/images/999/large/greed.png",
    });
    expect(metaCalls).toBe(0);
  });

  it("falls back to on-chain metadata when CoinGecko has no listing at all, routing the image through Kasor", async () => {
    const cg = createCoinGecko({
      keys: { pro: "pro-key" },
      fetch: (async () => Response.json({ data: [] })) as typeof fetch,
    });
    const GET = createAppearanceRoute({
      coingecko: () => cg,
      metadata: {
        read: async (mint) =>
          mint === GREED
            ? { name: "Pot Of Greed", symbol: "GREED", imageUrl: "https://ipfs.io/ipfs/QmGreed" }
            : undefined,
      },
      limiter: createLimiter({ windowMs: 60_000, max: 10 }),
    });
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      name: "Pot Of Greed",
      symbol: "GREED",
      image: `/api/tokens/image?mint=${GREED}`,
      fromMetadata: true,
    });
  });

  it("falls back to on-chain metadata when CoinGecko returns an empty stub listing", async () => {
    const cg = createCoinGecko({
      keys: { pro: "pro-key" },
      fetch: (async () =>
        Response.json({
          data: [{ attributes: { address: GREED, name: "", symbol: "", price_usd: null } }],
        })) as typeof fetch,
    });
    const GET = createAppearanceRoute({
      coingecko: () => cg,
      metadata: {
        read: async () => ({ name: "Pot Of Greed", symbol: "GREED" }),
      },
      limiter: createLimiter({ windowMs: 60_000, max: 10 }),
    });
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      name: "Pot Of Greed",
      symbol: "GREED",
      fromMetadata: true,
    });
  });
});
