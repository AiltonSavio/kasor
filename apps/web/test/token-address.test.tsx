import { expect, it, vi } from "vitest";
import Home from "@/app/page";
import sitemap from "@/app/sitemap";
import Token, { generateMetadata } from "@/app/tokens/[mint]/page";
import { checkoutGuideMarkdown, llmsTxt } from "@/lib/developers/checkoutGuide";
import { coinRoutes } from "@/server/coinRoutes";

vi.mock("@/server/siteUrl", () => ({ siteUrl: async () => new URL("https://kasor.test") }));
const reads = vi.hoisted(() => ({ page: vi.fn() }));
vi.mock("@/server/tokenPack/previewDeps", () => ({
  previewDeps: {
    market: async () => ({ symbol: "SOL", name: "Wrapped SOL" }),
    page: reads.page,
    packs: async () => [],
  },
}));
vi.mock("@/server/coinRoutes", () => ({ coinRoutes: { trending: vi.fn() } }));
const mint = "So11111111111111111111111111111111111111112";
const props = {
  params: Promise.resolve({ mint }),
  searchParams: Promise.resolve({ pack: "pokemon_25", ref: "ana" }),
};

it("keeps the picture and canonical URL independent of the referral", async () => {
  reads.page.mockResolvedValueOnce({ id: "design", revision: 7, draft: { title: "", packs: [] } });
  expect(await generateMetadata(props)).toMatchObject({
    title: "SOL | Kasor",
    alternates: { canonical: `/tokens/${mint}` },
    openGraph: {
      title: "SOL | Kasor",
      url: `/tokens/${mint}`,
      images: [{ url: `/tokens/${mint}/share-image?v=7`, type: "image/jpeg" }],
    },
  });
  expect(reads.page).toHaveBeenCalledWith(mint);
  const automatic = await generateMetadata(props);
  expect(automatic.alternates?.canonical).toBe(`/tokens/${mint}`);
  expect(automatic.openGraph).toMatchObject({
    url: `/tokens/${mint}`,
    images: [{ url: `/tokens/${mint}/share-image?v=0`, type: "image/jpeg" }],
  });
  expect(automatic.twitter).toMatchObject({ card: "summary_large_image" });
});

it("redirects at Next too and refuses a second mint on the destination", async () => {
  await expect(
    Home({
      searchParams: Promise.resolve({ token: mint, pack: "onepiece_50", ref: "ana", tag: ["a", "b"] }),
    }),
  ).rejects.toMatchObject({
    digest: expect.stringContaining(`/tokens/${mint}?pack=onepiece_50&ref=ana&tag=a&tag=b;308`),
  });
  await expect(
    Home({
      searchParams: Promise.resolve({ token: "not-a-mint" }),
    }),
  ).rejects.toMatchObject({
    digest: expect.stringContaining("/tokens/not-a-mint;307"),
  });
  const page = await Token({ ...props, searchParams: Promise.resolve({ token: mint }) });
  expect(page.props.query.token).toEqual([mint, mint]);
});

it("lists the finder's mint once and documents the same path on this host", async () => {
  vi.mocked(coinRoutes.trending).mockResolvedValueOnce(Response.json({ coins: [{ mint }, { mint }] }));
  expect(await sitemap()).toEqual([
    { url: "https://kasor.test/" },
    { url: "https://kasor.test/tokens" },
    { url: `https://kasor.test/tokens/${mint}` },
  ]);
  for (const write of [checkoutGuideMarkdown, llmsTxt])
    expect(write("https://kasor.test")).toContain("https://kasor.test/tokens/MINT");
});

it("moves an old link to the path only for one valid mint", async () => {
  const { legacyMintPath } = await import("@/lib/routes");
  const old = (query: string) => legacyMintPath(new URLSearchParams(query));
  expect(old(`token=${mint}&pack=pokemon_25&ref=ana`)).toBe(`/tokens/${mint}?pack=pokemon_25&ref=ana`);
  expect(old("token=11111111111111111111111111111111")).toBe("/tokens/11111111111111111111111111111111");
  expect(old("token=111111111111111111111111111111111")).toBeUndefined();
  expect(old(`token=${mint}&token=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263`)).toBeUndefined();
  expect(old("token=")).toBeUndefined();
});
