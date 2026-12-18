import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Page, { generateMetadata } from "@/app/open/[mint]/page";
import { CATEGORIES, type Pack } from "@/lib/packs";
import type { Published } from "@/lib/tokenPack/community";
import type { PreviewDeps } from "@/server/tokenPack/previewFacts";

const reads = vi.hoisted(() => ({ current: undefined as unknown as PreviewDeps }));
vi.mock("@/server/tokenPack/previewDeps", () => ({
  previewDeps: new Proxy({}, { get: (_, key) => (reads.current as never)[key] }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "beta.kasor.app", "user-agent": "iPhone" }),
}));

const MINT = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const LOGO = "https://coin-images.coingecko.com/coins/images/33566/large/dogwifhat.jpg";
const pack = (code: string, price: number, category: string, name: string) =>
  ({ code, price, name, category: CATEGORIES.find((c) => c.id === category) }) as Pack;
const PACKS = [pack("onepiece_50", 50, "onepiece", "One Piece Fair Wind")];

function use(over: Partial<PreviewDeps> = {}) {
  reads.current = {
    market: async () => ({ symbol: "WIF", name: "dogwifhat", image: LOGO }),
    page: async () => undefined,
    packs: async () => PACKS,
    ...over,
  };
}
const props = (search: Record<string, string> = {}) => ({
  params: Promise.resolve({ mint: MINT }),
  searchParams: Promise.resolve(search),
});

beforeEach(() => use());

describe("the wallet chooser says what the buyer is opening", () => {
  it("titles the page with the Pack and the token, and keeps it out of search", async () => {
    const m = await generateMetadata(props({ pack: "onepiece_50" }));
    expect(m.title).toBe("Open One Piece Fair Wind $50 on WIF | Kasor");
    expect(m.robots).toMatchObject({ index: false });
  });

  it("titles the page with the token when the link has no Pack", async () => {
    expect((await generateMetadata(props())).title).toBe("Open WIF Packs | Kasor");
  });

  it("shows the token's logo and name and the Pack on the screen, beside the three choices", async () => {
    const html = renderToStaticMarkup(await Page(props({ pack: "onepiece_50" })));
    expect(html).toContain(`src="${LOGO}"`);
    expect(html).toContain("dogwifhat");
    expect(html).toContain("One Piece Fair Wind");
    expect(html).toContain("$50");
    expect(html).toContain("Open in Phantom");
    expect(html).not.toContain(`${MINT.slice(0, 12)}…`);
  });

  it("does not name a Pack the page no longer sells", async () => {
    use({
      page: async () =>
        ({
          id: "c".repeat(32),
          revision: 2,
          draft: { mint: MINT, title: "", packs: ["onepiece_50"] },
        }) as Published,
    });
    const html = renderToStaticMarkup(await Page(props({ pack: "pokemon_50" })));
    expect(html).toContain("dogwifhat");
    expect(html).not.toContain("opening-pack");
    expect((await generateMetadata(props({ pack: "pokemon_50" }))).title).toBe("Open WIF Packs | Kasor");
  });

  it("is still the chooser, with a plain title, when the token cannot be read", async () => {
    use({
      market: async () => undefined,
      page: async () => {
        throw new Error("Token page temporarily unavailable");
      },
    });
    const html = renderToStaticMarkup(await Page(props({ pack: "onepiece_50" })));
    expect(html).toContain("Open in Phantom");
    expect(html).toContain("Continue in browser");
    expect((await generateMetadata(props({ pack: "onepiece_50" }))).title).toBe("Open in a wallet | Kasor");
  });
});
