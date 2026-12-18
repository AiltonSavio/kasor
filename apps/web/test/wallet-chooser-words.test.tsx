import { readFileSync } from "node:fs";
import { join } from "node:path";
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
const request = vi.hoisted(() => ({ agent: "iPhone" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "beta.kasor.app", "user-agent": request.agent }),
}));
vi.mock("next/navigation", async (original) => ({
  ...(await original<object>()),
  redirect: (path: string) => {
    throw new Error(`redirected to ${path}`);
  },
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

beforeEach(() => {
  request.agent = "iPhone";
  use();
});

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
    expect(html).toContain(`href="${LOGO}"`);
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

  const owned =
    (color: string, title = "") =>
    async () =>
      ({
        id: "c".repeat(32),
        revision: 2,
        draft: { mint: MINT, title, color, packs: ["onepiece_50"] },
      }) as Published;

  it("shows the Pack's Pouch with the token's logo on it", async () => {
    const html = renderToStaticMarkup(await Page(props({ pack: "onepiece_50" })));
    expect(html).toContain("/packs/token/onepiece-50.webp");
    expect(html).toMatch(/opening-pouch[\s\S]*opening-seal" src="https:\/\/coin-images/);
  });

  it("puts each wallet's mark on its button", async () => {
    const html = renderToStaticMarkup(await Page(props({ pack: "onepiece_50" })));
    expect(html).toMatch(/data-wallet="phantom"[\s\S]*Open in Phantom/);
    expect(html).toMatch(/data-wallet="solflare"[\s\S]*Open in Solflare/);
    // Each wallet's own published icon, never a drawing of it.
    expect(html).toContain('src="/wallets/phantom.svg"');
    expect(html).toContain('src="/wallets/solflare.svg"');
    for (const wallet of ["phantom", "solflare"])
      expect(readFileSync(join(__dirname, `../public/wallets/${wallet}.svg`), "utf8")).toContain("<svg");
  });

  it("takes the owner's page colour for its look, and Kasor's own look when there is no page", async () => {
    use({ page: owned("#ff6600") });
    const themed = renderToStaticMarkup(await Page(props({ pack: "onepiece_50" })));
    expect(themed).toContain("--token-accent:#ff6600");
    expect(themed).toContain('data-accent="token"');
    use();
    const plain = renderToStaticMarkup(await Page(props({ pack: "onepiece_50" })));
    expect(plain).not.toContain("--token-accent");
    expect(plain).not.toContain("data-accent");
  });

  it("still names the owner's page in its head when the market read fails", async () => {
    use({ market: async () => undefined, page: owned("#ff6600", "Wif Club") });
    const html = renderToStaticMarkup(await Page(props({ pack: "onepiece_50" })));
    expect(html).toContain("Wif Club");
    expect(html).toContain("One Piece Fair Wind");
    expect((await generateMetadata(props({ pack: "onepiece_50" }))).title).toBe(
      "Open One Piece Fair Wind $50 on Wif Club | Kasor",
    );
  });

  it("sends a desktop browser on without reading the token, its page or the Packs", async () => {
    const read = vi.fn(async () => undefined);
    use({
      market: read,
      page: read,
      packs: async () => {
        await read();
        return [];
      },
    });
    request.agent = "X11; Linux x86_64";
    await expect(Page(props({ pack: "onepiece_50" }))).rejects.toThrow("redirected to /tokens/");
    expect((await generateMetadata(props({ pack: "onepiece_50" }))).title).toBe("Open in a wallet | Kasor");
    expect(read).not.toHaveBeenCalled();
  });
});
