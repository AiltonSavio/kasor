import { describe, expect, it, vi } from "vitest";

const drawn = vi.hoisted(() => ({ render: vi.fn(async () => new Response("png")) }));
vi.mock("@/server/tokenPack/sharePicture", async (original) => ({
  ...(await original<object>()),
  renderSharePicture: drawn.render,
}));
const MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const ID = "a".repeat(32);
vi.mock("@/server/tokenPack/published", () => ({
  publishedPage: async (id: string) => (id === ID ? { id, revision: 3, draft: { mint: MINT } } : undefined),
}));

const get = async (id: string, query = "") => {
  const { GET } = await import("@/app/token-pack/[id]/opengraph-image/route");
  return GET(new Request(`https://beta.kasor.app/token-pack/${id}/opengraph-image${query}`), {
    params: Promise.resolve({ id }),
  });
};

describe("an old shared link's picture address", () => {
  it("draws the token page's picture for the page it names", async () => {
    const response = await get(ID, "?v=3&pack=onepiece_50");
    expect(response.status).toBe(200);
    expect(drawn.render).toHaveBeenCalledWith(
      { mint: MINT, pack: "onepiece_50", layout: "hero" },
      undefined,
      expect.any(Function),
    );
  });

  it("is not found for a page that does not exist", async () => {
    expect((await get("b".repeat(32))).status).toBe(404);
  });
});
