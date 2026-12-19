import type { Metadata } from "next";
import { describe, expect, it, vi } from "vitest";
import { CATEGORIES, type Pack } from "@/lib/packs";
import type { Published } from "@/lib/tokenPack/community";
import type { PreviewDeps } from "@/server/tokenPack/previewFacts";

vi.mock("@/server/siteUrl", () => ({ siteUrl: async () => new URL("https://beta.kasor.app") }));
const reads = vi.hoisted(() => ({ current: undefined as unknown as PreviewDeps }));
vi.mock("@/server/tokenPack/previewDeps", () => ({
  previewDeps: new Proxy({}, { get: (_, key) => (reads.current as never)[key] }),
}));

const MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const pack = (code: string, price: number, category: string, name: string) =>
  ({ code, price, name, category: CATEGORIES.find((c) => c.id === category) }) as Pack;
const PACKS = [
  pack("onepiece_50", 50, "onepiece", "One Piece Fair Wind"),
  pack("pokemon_50", 50, "pokemon", "Pokémon Storm Peak"),
];
const WIF = { symbol: "WIF", name: "dogwifhat", marketCapUsd: 2_100_000_000 };

function use(over: Partial<PreviewDeps> = {}) {
  reads.current = { market: async () => WIF, page: async () => undefined, packs: async () => PACKS, ...over };
}
const owned =
  (packs: string[], title = "", revision = 6) =>
  async () =>
    ({ id: "b".repeat(32), revision, draft: { mint: MINT, title, packs } }) as Published;

async function metadataFor(search: Record<string, string | undefined> = {}): Promise<Metadata> {
  const { generateMetadata } = await import("@/app/tokens/[mint]/page");
  return generateMetadata({ params: Promise.resolve({ mint: MINT }), searchParams: Promise.resolve(search) });
}
const picturesOf = (m: Metadata, key: "openGraph" | "twitter") => [m[key]?.images ?? []].flat();
const imageOf = (m: Metadata, key: "openGraph" | "twitter") => {
  const first = picturesOf(m, key)[0];
  return typeof first === "object" && first && "url" in first ? String(first.url) : String(first);
};

describe("a token page's link preview", () => {
  it("names the token and shows its picture, with no Pack in the link", async () => {
    use();
    const m = await metadataFor();
    expect(m.title).toBe("WIF $2.1B | Kasor");
    expect(m.openGraph?.title).toBe("WIF $2.1B | Kasor");
    expect(m.twitter?.title).toBe("WIF $2.1B | Kasor");
    expect(m.description).toBe("Rip graded card Packs with dogwifhat on Kasor.");
    expect(imageOf(m, "openGraph")).toBe(`/tokens/${MINT}/share-image?v=0&pack=onepiece_50`);
    expect(imageOf(m, "twitter")).toBe(imageOf(m, "openGraph"));
  });

  it("tells chat apps the picture is a 1200 by 630 JPEG, so they can lay out the card before it loads", async () => {
    use();
    const m = await metadataFor({ pack: "pokemon_50" });
    for (const key of ["openGraph", "twitter"] as const)
      expect(picturesOf(m, key)[0]).toMatchObject({ width: 1200, height: 630, type: "image/jpeg" });
  });

  it("names the Pack and its price when the link's Pack is on the page", async () => {
    use();
    const m = await metadataFor({ pack: "pokemon_50", entrance: "telegram", details: "1" });
    expect(m.title).toBe("WIF $2.1B | Kasor");
    expect(m.openGraph?.title).toBe("Pokémon Storm Peak $50 on WIF | Kasor");
    expect(m.twitter?.title).toBe("Pokémon Storm Peak $50 on WIF | Kasor");
    expect(m.openGraph?.description).toBe(
      "Rip Pokémon Storm Peak, a $50 graded card Pack, with dogwifhat on Kasor.",
    );
    expect(imageOf(m, "openGraph")).toBe(`/tokens/${MINT}/share-image?v=0&pack=pokemon_50`);
  });

  it("names the owner's page, and its revision is in the picture's address", async () => {
    use({ page: owned(["onepiece_50"], "Wif Club", 6) });
    const m = await metadataFor({ pack: "onepiece_50" });
    expect(m.title).toBe("Wif Club $2.1B | Kasor");
    expect(m.openGraph?.title).toBe("One Piece Fair Wind $50 on Wif Club | Kasor");
    expect(imageOf(m, "openGraph")).toBe(`/tokens/${MINT}/share-image?v=6&pack=onepiece_50`);
  });

  it("gives a changed page, and another Pack, another picture address", async () => {
    use({ page: owned(["onepiece_50"], "", 6) });
    const before = imageOf(await metadataFor(), "openGraph");
    use({ page: owned(["onepiece_50"], "", 7) });
    expect(imageOf(await metadataFor(), "openGraph")).not.toBe(before);
    use({ page: owned(["onepiece_50", "pokemon_50"], "", 6) });
    expect(imageOf(await metadataFor({ pack: "pokemon_50" }), "openGraph")).not.toBe(before);
  });

  it("does not name a Pack the page no longer sells, and shows the page's first", async () => {
    use({ page: owned(["onepiece_50"]) });
    const m = await metadataFor({ pack: "pokemon_50" });
    expect(m.title).toBe("WIF $2.1B | Kasor");
    expect(imageOf(m, "openGraph")).toBe(`/tokens/${MINT}/share-image?v=6&pack=onepiece_50`);
  });

  it("has no market cap in the title when none is known", async () => {
    use({ market: async () => ({ symbol: "WIF", name: "dogwifhat" }) });
    expect((await metadataFor()).title).toBe("WIF | Kasor");
  });

  it("says Token Packs, and still has a picture, when the token cannot be read", async () => {
    use({ market: async () => undefined });
    const m = await metadataFor();
    expect(m.title).toBe("Token Packs | Kasor");
    expect(imageOf(m, "openGraph")).toContain("/share-image?");
  });

  it("keeps the canonical address free of the Pack and the referral", async () => {
    use();
    const m = await metadataFor({ pack: "pokemon_50", ref: "ana" });
    expect(m.alternates?.canonical).toBe(`/tokens/${MINT}`);
    expect(m.openGraph).toMatchObject({ url: `/tokens/${MINT}` });
  });

  it("never carries the Tokens list's description", async () => {
    const { metadata: list } = await import("@/app/tokens/page");
    for (const search of [{}, { pack: "pokemon_50" }]) {
      use();
      const m = await metadataFor(search);
      expect(m.description).not.toBe(list.description);
      expect(String(m.openGraph?.description)).not.toBe(list.description);
    }
  });
});

describe("a token page whose preview cannot be built", () => {
  const words = (m: Metadata) => `${m.title} ${m.description} ${m.openGraph?.description}`;

  it("has its own words for an address with a problem, not the Tokens list's", async () => {
    use();
    const { generateMetadata } = await import("@/app/tokens/[mint]/page");
    const { metadata: list } = await import("@/app/tokens/page");
    const m = await generateMetadata({
      params: Promise.resolve({ mint: "not-a-mint" }),
      searchParams: Promise.resolve({}),
    });
    expect(m.title).toBe("Token Packs | Kasor");
    expect(m.description).toBe("Rip graded card Packs with this token on Kasor.");
    expect(m.description).not.toBe(list.description);
    expect(String(m.openGraph?.description)).not.toBe(list.description);
  });

  it("is plain words, not an error, when the page store is down", async () => {
    use({
      page: async () => {
        throw new Error("Token page temporarily unavailable");
      },
    });
    const m = await metadataFor({ pack: "onepiece_50" });
    expect(m.title).toBe("Token Packs | Kasor");
    expect(words(m)).not.toContain("Solana tokens on Kasor");
  });

  it("stays plain, not an error, for the old shared link when the page store is down", async () => {
    vi.doMock("@/server/tokenPack/published", () => ({
      resolveLink: async () => {
        throw new Error("Token page temporarily unavailable");
      },
    }));
    vi.resetModules();
    const { generateMetadata } = await import("@/app/token-pack/[id]/page");
    const m = await generateMetadata({
      params: Promise.resolve({ id: "a".repeat(32) }),
      searchParams: Promise.resolve({}),
    });
    expect(m.title).toBe("Token Packs | Kasor");
    vi.doUnmock("@/server/tokenPack/published");
  });
});
