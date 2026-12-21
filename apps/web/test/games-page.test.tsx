// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { answerFetch } from "@/app/dev/fixtureFetch";
import { checkoutBonk, gamesAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import Page from "@/app/tokens/[mint]/games/page";
import { PlayTogether } from "@/components/SplitCard";
import { Games } from "@/components/tokens/Games";
import { Shelf } from "@/components/tokens/Shelf";
import { ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { modePolicy } from "@/lib/games/availability";
import type { Pack } from "@/lib/packs";
import { gamesPath, mintPath } from "@/lib/routes";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/components/tokens/useTokenCheckout", () => ({
  useTokenCheckout: () => ({ recoveries: [], ripButton: { label: "Rip" } }),
}));
vi.mock("@/components/PackCarousel", () => ({ PackCarousel: () => null }));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const config = vi.hoisted(() => ({ network: "mainnet" }));
vi.mock("@/lib/config", async (original) => ({
  ...(await original<typeof import("@/lib/config")>()),
  get NETWORK() {
    return config.network;
  },
}));
const page = (mint: string, query = {}) =>
  Page({ params: Promise.resolve({ mint }), searchParams: Promise.resolve(query) });
it("answers not found and omits the secondary link on mainnet", async () => {
  config.network = "mainnet";
  expect(renderToStaticMarkup(<Games mint={checkoutBonk.mint} />)).toBe("");
  await expect(page(checkoutBonk.mint, { pack: "eionepiece_25" })).rejects.toThrow("404");
  expect(
    renderToStaticMarkup(
      <PlayTogether mint={checkoutBonk.mint} pack={{ code: "eionepiece_25", price: 25 } as Pack} />,
    ),
  ).toBe("");
});
it("accepts one Solana mint only on devnet", async () => {
  config.network = "devnet";
  await expect(page("invalid")).rejects.toThrow("404");
  await expect(page(checkoutBonk.mint, { token: "other" })).rejects.toThrow("404");
  await expect(page(checkoutBonk.mint, { pack: "eionepiece_25" })).resolves.toBeTruthy();
});

it("lets a visitor inspect unclaimed BONK, change Pack and go Back without a wallet", async () => {
  config.network = "devnet";
  const { mint } = checkoutBonk;
  const first = "eionepiece_25";
  const next = "onepiece_50";
  const packs = home.packs.filter((p) => [first, next].includes(p.code)).reverse() as Pack[];
  const payments = ripPayments();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const reads: string[] = [];
  const stop = answerFetch((url) => {
    reads.push(url);
    return gamesAnswer("automatic", undefined, url);
  });
  const router = {
    prefetch: async () => {},
    push: (href: string) => {
      window.history.pushState(null, "", href);
      render();
    },
  };
  const render = () =>
    root.render(
      <RouterContext.Provider value={router as never}>
        {location.pathname.endsWith("/games") ? (
          <Games mint={mint} />
        ) : (
          <Shelf mint={mint} packs={packs} payments={payments} checkingMissing={false} seal={{}} />
        )}
      </RouterContext.Provider>,
    );
  const show = () => act(async () => render());
  try {
    vi.stubGlobal(
      "IntersectionObserver",
      class extends IntersectionObserver {
        constructor(private notify: IntersectionObserverCallback) {
          super(notify);
        }
        override observe(target: Element) {
          this.notify([{ target, isIntersecting: true } as IntersectionObserverEntry], this);
        }
      },
    );
    window.history.replaceState(null, "", mintPath(mint, first));
    await show();
    const together = () => host.querySelector<HTMLAnchorElement>('a[href*="/games?"]');
    const link = together();
    expect(document.activeElement).not.toBe(link);
    expect(reads.filter((url) => url.includes("/api/split/prices"))).toEqual([]);
    expect(link?.textContent).toContain("Play together");
    expect(link?.textContent).toContain("Multiplayer games");
    expect(link?.textContent).not.toContain("USDC");
    expect(link?.getAttribute("href")).toBe(gamesPath(mint, first));
    link?.focus();
    expect(document.activeElement).toBe(link);
    await act(async () => link?.click());
    expect(location.pathname + location.search).toBe(gamesPath(mint, first));
    expect(host.textContent).toContain("BONK");
    expect(host.textContent).toContain(mint);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Multiplayer games");
    expect(host.textContent).toContain("37.50 test USDC");
    expect(host.querySelector('a[href*="/split"]')).toBeNull();
    expect(host.querySelector('a[href*="/address/"]')?.getAttribute("href")).toBe(
      `https://explorer.solana.com/address/${mint}`,
    );
    const change = [...host.querySelectorAll("button")].find((b) => b.textContent === "Change Pack");
    await act(async () => change?.click());
    expect(host.querySelector("dialog")?.open).toBe(true);
    const choice = [...host.querySelectorAll<HTMLButtonElement>("dialog button")].find((b) =>
      b.textContent?.includes("Fair Wind"),
    );
    await act(async () => choice?.click());
    expect(location.pathname + location.search).toBe(gamesPath(mint, next));
    await show();
    expect(host.textContent).not.toContain("12.50 test USDC");
    expect(host.querySelector('a[href*="/split"]')).toBeNull();
    expect(host.querySelector(`a[href="${mintPath(mint, next)}"]`)).toBeTruthy();
    window.history.back();
    await vi.waitFor(() => expect(location.search).toBe(`?pack=${first}`));
    await show();
    expect(host.querySelector("h2")?.textContent).toContain("Calm Sea");
    const back = host.querySelector<HTMLAnchorElement>("main > a");
    await act(async () => back?.click());
    expect(host.querySelector("h2.pack-title")?.textContent).toContain("Calm Sea");
    expect(together()?.getAttribute("href")).toBe(gamesPath(mint, first));
    expect(document.activeElement).toBe(together());
    await act(async () => root.render(null));
    await show();
    expect(document.activeElement).not.toBe(together());
  } finally {
    act(() => root.unmount());
    host.remove();
    stop();
    vi.unstubAllGlobals();
  }
});

it("holds the last good price through a background refresh and drops it on failure", async () => {
  config.network = "devnet";
  const { mint } = checkoutBonk;
  const host = document.createElement("div");
  const root = createRoot(host);
  const stop = answerFetch((url) => gamesAnswer("cheaper", undefined, url));
  try {
    window.history.replaceState(null, "", gamesPath(mint, "eionepiece_25"));
    await act(async () => root.render(<Games mint={mint} />));
    const line = () => host.querySelector('[role="status"]')?.textContent;
    expect(line()).toBe("Multiplayer games from 12.50 test USDC");
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(host.querySelector("article [aria-live]")).toBeNull();
    expect(host.textContent).toContain("Not open yet");
    expect(host.querySelector('a[href*="/split?"]')?.getAttribute("href")).toContain(
      "design=legacy.1&source=button",
    );
    const pending = Promise.withResolvers<void>();
    const read = window.fetch;
    vi.stubGlobal("fetch", async (url: string) => {
      await pending.promise;
      return url.includes("split") ? new Response(null, { status: 503 }) : read(url);
    });
    let refresh: Promise<void>[] = [];
    await act(async () => {
      refresh = ["packs", "split-prices"].map((key) => root.client.invalidateQueries({ queryKey: [key] }));
    });
    expect(line()).toBe("Multiplayer games from 12.50 test USDC");
    await act(async () => {
      pending.resolve();
      await Promise.all(refresh);
    });
    expect(line()).toBe("Multiplayer games");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    stop();
  }
});

vi.mock("@/server/tokenPack/published", () => ({ canonicalPage: vi.fn() }));
vi.mock("@/components/SplitPackScreen", () => ({ SplitPackScreen: () => null }));
it("lands the enabled Games link on the Split screen and rejects a changed revision", async () => {
  config.network = "devnet";
  const { default: Split } = await import("@/app/packs/[code]/split/page");
  const { canonicalPage } = await import("@/server/tokenPack/published");
  const { studioDesign } = await import("@/app/dev/creator-fixtures");
  const { gamesFor, modePolicy } = await import("@/lib/games/availability");
  const code = "eionepiece_25";
  const published = { ...studioDesign, draft: { ...studioDesign.draft, packs: [code] } };
  vi.mocked(canonicalPage).mockResolvedValue(published);
  const game = gamesFor({
    network: "devnet",
    page: published,
    selected: code,
    catalog: home.packs as Pack[],
    policy: modePolicy,
    stale: false,
    questions: [
      { id: "grade", title: "Grade?", answers: [{ label: "PSA 10", price: "12500000", odds: 0.5 }] },
    ],
  })[1];
  const query = Object.fromEntries(new URL(game.href ?? "", location.href).searchParams);
  const open = () => Split({ params: Promise.resolve({ code }), searchParams: Promise.resolve(query) });
  await expect(open()).resolves.toMatchObject({
    props: { code, context: { mint: checkoutBonk.mint, source: "button" } },
  });
  query.design = "legacy.2";
  await expect(open()).rejects.toThrow("NEXT_REDIRECT");
});

it("keeps each primary action on its Game", async () => {
  config.network = "devnet";
  const host = document.createElement("div");
  const root = createRoot(host);
  const stop = answerFetch((url) => gamesAnswer("cheaper", undefined, url));
  const mint = checkoutBonk.mint;
  const href = "/dev/games/waiting?pack=eionepiece_25";
  try {
    window.history.replaceState(null, "", gamesPath(mint, "eionepiece_25"));
    await act(async () =>
      root.render(
        <Games
          mint={mint}
          fixture={{ policy: { ...modePolicy, room: { state: "available", href } }, stale: false }}
        />,
      ),
    );
    const [room, split, battle] = host.querySelectorAll("article");
    const destination = (game: Element, name: string) =>
      [...game.querySelectorAll("a")].find((a) => a.textContent === name)?.getAttribute("href");
    expect(destination(room, "Start a room")).toBe(href);
    const splitUrl = `/packs/eionepiece_25/split?token=${mint}&design=legacy.1&source=button`;
    expect(destination(split, "See Pack Split")).toBe(splitUrl);
    expect(destination(battle, "See Pack Split")).toBe(splitUrl);
  } finally {
    act(() => root.unmount());
    stop();
  }
});
it("left aligns Back to Packs on phones and wide screens", async () => {
  config.network = "devnet";
  const host = document.createElement("div");
  const root = createRoot(host);
  const stop = answerFetch((url) => gamesAnswer("automatic", undefined, url));
  try {
    await act(async () => root.render(<Games mint={checkoutBonk.mint} />));
    const css =
      readFileSync("src/app/globals.css", "utf8") + readFileSync("src/components/tokens/games.css", "utf8");
    for (const width of [360, 390, 800, 1440]) {
      const viewport = new Window({ width, height: 844 });
      try {
        const doc = viewport.document;
        doc.head.innerHTML = `<style>${css}</style>`;
        doc.body.innerHTML = host.innerHTML;
        const back = doc.querySelector("main > a");
        if (!back) throw Error("Missing Back link");
        const style = viewport.getComputedStyle(back);
        expect(style.justifyContent).toBe("flex-start");
        expect(style.paddingLeft).toBe("0px");
      } finally {
        await viewport.happyDOM.close();
      }
    }
  } finally {
    act(() => root.unmount());
    stop();
  }
});

it.each(["/api/checkout/pages", "/api/split/prices"])(
  "retries a failed %s without claiming Split is off or empty",
  async (path) => {
    config.network = "devnet";
    const rootHost = document.createElement("div");
    const root = createRoot(rootHost);
    let fail = true;
    const stop = answerFetch((url) =>
      fail && url.startsWith(path) ? { status: 503, json: {} } : gamesAnswer("cheaper", undefined, url),
    );
    try {
      window.history.replaceState(null, "", gamesPath(checkoutBonk.mint, "eionepiece_25"));
      await act(async () => root.render(<Games mint={checkoutBonk.mint} />));
      expect(rootHost.textContent).toContain("Pack Split could not be checked.");
      expect(rootHost.textContent).not.toContain("12.50 test USDC");
      fail = false;
      await act(async () =>
        [...rootHost.querySelectorAll("button")].find((b) => b.textContent === "Try again")?.click(),
      );
      expect(rootHost.textContent).toContain("Multiplayer games from 12.50 test USDC");
    } finally {
      act(() => root.unmount());
      stop();
    }
  },
);
