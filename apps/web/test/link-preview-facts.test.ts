import { describe, expect, it } from "vitest";
import { CATEGORIES, type Pack } from "@/lib/packs";
import type { Draft, Published } from "@/lib/tokenPack/community";
import { type PreviewDeps, readPreviewFacts } from "@/server/tokenPack/previewFacts";

const MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";

const pack = (code: string, price: number, category: string, name: string) =>
  ({ code, price, name, category: CATEGORIES.find((c) => c.id === category) }) as Pack;
const POKEMON_50 = pack("pokemon_50", 50, "pokemon", "Pokémon Storm Peak");
const ONEPIECE_50 = pack("onepiece_50", 50, "onepiece", "One Piece Fair Wind");
const ONEPIECE_250 = pack("onepiece_250", 250, "onepiece", "One Piece High Seas");

const WIF = {
  symbol: "WIF",
  name: "dogwifhat",
  image: "https://coin-images.coingecko.com/wif.png",
  marketCapUsd: 2_100_000_000,
};

const published = (draft: Partial<Draft>, revision = 4): Published => ({
  id: "a".repeat(32),
  revision,
  draft: { mint: MINT, title: "", packs: [], ...draft } as Draft,
});

function deps(over: Partial<PreviewDeps> = {}): PreviewDeps {
  return {
    market: async () => WIF,
    page: async () => undefined,
    packs: async () => [POKEMON_50, ONEPIECE_50, ONEPIECE_250],
    ...over,
  };
}

describe("what a shared token link shows of its token", () => {
  it("reads the token's name, ticker, logo and market cap", async () => {
    const facts = await readPreviewFacts(MINT, undefined, deps());
    expect(facts.token).toEqual(WIF);
  });

  it("has no token when it cannot be read, and still answers", async () => {
    const facts = await readPreviewFacts(MINT, undefined, {
      ...deps(),
      market: async () => {
        throw new Error("CoinGecko is down");
      },
    });
    expect(facts.token).toBeUndefined();
    expect(facts.pack?.code).toBe("pokemon_50");
  });

  it("takes the owner's page title, and the revision that versions the picture", async () => {
    const facts = await readPreviewFacts(
      MINT,
      undefined,
      deps({ page: async () => published({ title: "Wif Club" }, 9) }),
    );
    expect(facts.page).toEqual({ id: "a".repeat(32), revision: 9, title: "Wif Club" });
  });

  it("does not hide a page it could not read behind a page-less preview", async () => {
    await expect(
      readPreviewFacts(MINT, undefined, {
        ...deps(),
        page: async () => {
          throw new Error("Token page temporarily unavailable");
        },
      }),
    ).rejects.toThrow("temporarily unavailable");
  });
});

describe("which Pack a shared link shows", () => {
  it("shows the linked Pack, and names it, when it is on the page", async () => {
    const facts = await readPreviewFacts(
      MINT,
      "onepiece_250",
      deps({ page: async () => published({ packs: ["onepiece_50", "onepiece_250"] }) }),
    );
    expect(facts.pack).toMatchObject({ code: "onepiece_250", name: "One Piece High Seas", price: 250 });
    expect(facts.linked).toBe(true);
  });

  it("shows the page's first Pack, and names none, when the linked Pack left the page", async () => {
    const facts = await readPreviewFacts(
      MINT,
      "pokemon_50",
      deps({ page: async () => published({ packs: ["onepiece_50"] }) }),
    );
    expect(facts.pack?.code).toBe("onepiece_50");
    expect(facts.linked).toBe(false);
  });

  it("shows the page's first Pack when the link carries none", async () => {
    const facts = await readPreviewFacts(
      MINT,
      undefined,
      deps({ page: async () => published({ packs: ["onepiece_250", "onepiece_50"] }) }),
    );
    // In the catalogue's order, as the token page lists them.
    expect(facts.pack?.code).toBe("onepiece_50");
    expect(facts.linked).toBe(false);
  });

  it("offers every Pack on sale to a token with no page", async () => {
    const facts = await readPreviewFacts(MINT, "onepiece_250", deps());
    expect(facts.pack?.code).toBe("onepiece_250");
    expect(facts.linked).toBe(true);
  });

  it("shows no Pack when the Packs cannot be read", async () => {
    const facts = await readPreviewFacts(MINT, "onepiece_250", { ...deps(), packs: async () => [] });
    expect(facts.pack).toBeUndefined();
    expect(facts.linked).toBe(false);
  });
});
