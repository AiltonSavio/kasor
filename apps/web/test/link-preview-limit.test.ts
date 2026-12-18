import { describe, expect, it, vi } from "vitest";
import { CoinGeckoUnavailable } from "@/server/coingecko";

const runtime = vi.hoisted(() => ({
  market: vi.fn(async () => ({ market: { symbol: "WIF", name: "dogwifhat" }, readAt: 0 })),
  hit: vi.fn(
    async (_key: string): Promise<{ ok: true } | { ok: false; retryAfterSecs: number }> => ({
      ok: true,
    }),
  ),
}));
vi.mock("@/server/tokenPack/runtime", () => ({
  tokenCoinGecko: () => ({ market: runtime.market }),
  tokenLimiter: { hit: runtime.hit },
}));
vi.mock("@/server/tokenPack/published", () => ({ canonicalPage: async () => undefined }));
vi.mock("@/server/packCatalogue", () => ({ catalogueToSellFrom: async () => undefined }));

const MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

describe("a link preview's CoinGecko read goes through the token screens' limit", () => {
  it("reads the token when the limit admits it, counting the read", async () => {
    const { previewDeps } = await import("@/server/tokenPack/previewDeps");
    expect(await previewDeps.market(MINT)).toEqual({ symbol: "WIF", name: "dogwifhat" });
    expect(runtime.hit).toHaveBeenCalledOnce();
  });

  it("is refused, and never asks CoinGecko, past the limit", async () => {
    runtime.hit.mockResolvedValueOnce({ ok: false, retryAfterSecs: 12 });
    runtime.market.mockClear();
    const { previewDeps } = await import("@/server/tokenPack/previewDeps");
    await expect(previewDeps.market(MINT)).rejects.toBeInstanceOf(CoinGeckoUnavailable);
    expect(runtime.market).not.toHaveBeenCalled();
  });

  it("leaves the picture and the words plain, not broken, when refused", async () => {
    runtime.hit.mockResolvedValue({ ok: false, retryAfterSecs: 12 });
    const { previewDeps } = await import("@/server/tokenPack/previewDeps");
    const { readPreviewFacts } = await import("@/server/tokenPack/previewFacts");
    const facts = await readPreviewFacts(MINT, undefined, previewDeps);
    expect(facts.token).toBeUndefined();
    expect(facts.degraded).toBe(true);
  });
});
