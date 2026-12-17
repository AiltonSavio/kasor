import { expect, it, vi } from "vitest";
import Home from "@/app/page";
import sitemap from "@/app/sitemap";
import Token, { generateMetadata } from "@/app/tokens/[mint]/page";
import { NETWORK } from "@/lib/config";
import { checkoutGuideMarkdown, llmsTxt } from "@/lib/developers/checkoutGuide";
import { coinRoutes } from "@/server/coinRoutes";
import { canonicalPage } from "@/server/tokenPack/published";

vi.mock("@/server/siteUrl", () => ({ siteUrl: async () => new URL("https://kasor.test") }));
vi.mock("@/server/tokenPack/published", () => ({ canonicalPage: vi.fn() }));
vi.mock("@/server/coinRoutes", () => ({ coinRoutes: { trending: vi.fn() } }));
const mint = "So11111111111111111111111111111111111111112";
const props = {
  params: Promise.resolve({ mint }),
  searchParams: Promise.resolve({ pack: "pokemon_25", ref: "ana" }),
};

it("keeps the published image and canonical URL independent of Pack and referral", async () => {
  vi.mocked(canonicalPage).mockResolvedValueOnce({ id: "design", revision: 7 } as NonNullable<
    Awaited<ReturnType<typeof canonicalPage>>
  >);
  expect(await generateMetadata(props)).toMatchObject({
    title: "Token Packs · Kasor",
    alternates: { canonical: `/tokens/${mint}` },
    openGraph: {
      title: "Token Packs · Kasor",
      url: `/tokens/${mint}`,
      images: [`/token-pack/design/opengraph-image?network=${NETWORK}&mint=${mint}&v=7`],
    },
  });
  expect(canonicalPage).toHaveBeenCalledWith(mint);
  const automatic = await generateMetadata(props);
  expect(automatic.alternates?.canonical).toBe(`/tokens/${mint}`);
  expect(automatic.openGraph).toMatchObject({
    url: `/tokens/${mint}`,
    images: [{ url: "/brand/kasor-share.jpg" }],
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
