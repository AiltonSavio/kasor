import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pack } from "../src/lib/packs";

const state = vi.hoisted(() => ({ cached: undefined as Pack[] | undefined, warmed: 0 }));

vi.mock("../src/server/packs", () => ({
  cachedPacks: () => state.cached,
  currentPacks: () => {
    state.warmed += 1;
    return Promise.resolve([]);
  },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, prefetch: () => undefined }),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({ wallet: undefined, openConnect: () => undefined, fundedTick: 0 }),
}));
vi.mock("../src/components/GuideProvider", () => ({ useGuide: () => ({}) }));
vi.mock("../src/components/RipProvider", () => ({ useRip: () => ({}) }));
vi.mock("../src/components/rip3d/Rip3D", () => ({ preloadRip3D: () => undefined }));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("../src/components/PackCarousel", () => ({ PackCarousel: () => <div className="carousel-stub" /> }));
vi.mock("../src/components/PackTabs", () => ({ PackTabs: () => null }));
vi.mock("../src/components/PackFacts", () => ({ PackFacts: () => null }));
vi.mock("../src/components/PackBorrow", () => ({ PackBorrow: () => null }));

const pack = {
  code: "pokemon_100",
  name: "Pokémon Pack",
  category: "pokemon",
  price: 100,
} as unknown as Pack;

beforeEach(() => {
  state.cached = undefined;
  state.warmed = 0;
});

// the first import pulls in the whole first screen, which is slow on a busy machine
const SLOW = 30_000;

describe("the first screen's first pack", () => {
  it("is in the initial HTML when the server already knows the catalogue, with no skeleton to swap", {
    timeout: SLOW,
  }, async () => {
    state.cached = [pack];
    const { default: Page } = await import("../src/app/page");
    const { App } = await import("../src/components/App");
    const element = Page();
    expect(element.type).toBe(App);
    const html = renderToStaticMarkup(element);
    expect(html).toContain('<h1 class="pack-title">Pokémon Pack</h1>');
    expect(html).not.toContain("sk-");
  });

  it("falls back to the skeleton on a cold server, and starts reading the catalogue for the next visit", {
    timeout: SLOW,
  }, async () => {
    const { default: Page } = await import("../src/app/page");
    const html = renderToStaticMarkup(Page());
    expect(html).toContain("sk-");
    expect(html).not.toContain("Pokémon Pack");
    expect(state.warmed).toBe(1);
  });
});
