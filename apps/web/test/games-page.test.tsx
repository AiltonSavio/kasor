// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { RouterContext } from "next/dist/shared/lib/router-context.shared-runtime";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { studioDesign } from "@/app/dev/creator-fixtures";
import { answerFetch } from "@/app/dev/fixtureFetch";
import { checkoutBonk, gamesAnswer } from "@/app/dev/screens/[name]/fixtureReads";
import Page from "@/app/tokens/[mint]/games/page";
import { PlayTogether } from "@/components/SplitCard";
import { Games } from "@/components/tokens/Games";
import { Shelf } from "@/components/tokens/Shelf";
import { ripPayments } from "@/lib/checkoutRun/ripAttempt";
import { SHOWN_FOR } from "@/lib/data/client";
import { modePolicy } from "@/lib/games/availability";
import type { Pack } from "@/lib/packs";
import { pouchArtUrl } from "@/lib/pouchFace";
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
    const ride = { session: "checkout", source: "button", ref: "referrer" } as const;
    window.history.replaceState(null, "", mintPath(mint, first, ride));
    await show();
    const together = () => host.querySelector<HTMLAnchorElement>('a[href*="/games?"]');
    const link = together();
    expect(document.activeElement).not.toBe(link);
    expect(reads.filter((url) => url.includes("/api/split/prices"))).toEqual([]);
    expect(link?.textContent).toContain("Play together");
    expect(link?.textContent).not.toContain("›");
    expect(link?.textContent).toContain("Multiplayer games");
    expect(link?.textContent).not.toContain("USDC");
    expect(link?.getAttribute("href")).toBe(gamesPath(mint, first));
    link?.focus();
    expect(document.activeElement).toBe(link);
    await act(async () => link?.click());
    expect(location.pathname + location.search).toBe(gamesPath(mint, first));
    expect(host.querySelector('a[href="/leaderboard"]')?.textContent).toContain("Leaderboard");
    expect(host.textContent).toContain("BONK");
    const explorer = host.querySelector('a[href*="/address/"]');
    expect(explorer?.textContent).toBe("View BONK's mint on the explorer");
    expect(explorer?.getAttribute("title")).toBe(mint);
    expect(explorer?.parentElement?.querySelector('[width="20"]')).toBeTruthy();
    expect(explorer?.parentElement?.textContent).toContain(`${mint.slice(0, 4)}…${mint.slice(-4)}`);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Multiplayer games from 12.50 USDC");
    expect(host.textContent).toContain("37.50 USDC");
    // Nobody has claimed this page, and it offers Pack Split all the same.
    const split = () => host.querySelector('a[href*="/split?"]')?.getAttribute("href");
    expect(split()).toBe(`/packs/${first}/split?token=${mint}&design=none&source=button`);
    expect(host.textContent).not.toContain("Off on this page");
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
    const room = host.querySelector('article[aria-label="Mystery Pack Rooms"]');
    expect(room?.textContent).toContain("Entry 75.00 USDC");
    expect(room?.textContent).toContain(
      "Two Players, a $50 and a $100 Pack. A fair random pick gives each a 50% chance of either.",
    );
    expect(room?.textContent).not.toContain("less than your entry");
    expect(host.querySelector('article[aria-label="Pack Battles"]')?.textContent).toContain(
      "Entry 50.00 USDC",
    );
    expect(Array.from(room?.querySelectorAll("img") ?? [], (img) => img.getAttribute("src"))).toEqual([
      pouchArtUrl(50, "One Piece"),
      pouchArtUrl(100, "One Piece"),
    ]);
    // Each game stands in the light of its own art: a room's two Packs, a Split's one, a Battle's first Card.
    expect(room?.getAttribute("style")).toMatch(/--pair-low: ?\d+ \d+ \d+; ?--pair-high: ?\d+ \d+ \d+/);
    const light = (name: string) =>
      host.querySelector(`article[aria-label="${name}"] .lit-light`)?.getAttribute("style");
    expect(light("Pack Split")).toContain(pouchArtUrl(50, "One Piece"));
    const slab = host.querySelector('article[aria-label="Pack Battles"] .game-slab img');
    expect(light("Pack Battles")).toContain(slab?.getAttribute("src"));
    // No Answer of this Pack is priced here.
    expect(host.textContent).not.toContain("12.50 USDC");
    expect(split()).toBeUndefined();
    expect(host.querySelector(`a[href="${mintPath(mint, next, ride)}"]`)).toBeTruthy();
    window.history.back();
    await vi.waitFor(() => expect(location.search).toBe(`?pack=${first}`));
    await show();
    expect(host.querySelector("h2")?.textContent).toContain("Calm Sea");
    const back = host.querySelector<HTMLAnchorElement>("main > a");
    await act(async () => back?.click());
    expect(location.pathname + location.search).toBe(mintPath(mint, first, ride));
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
    expect(line()).toBe("Multiplayer games from 12.50 USDC");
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
    expect(line()).toBe("Multiplayer games from 12.50 USDC");
    await act(async () => {
      pending.resolve();
      await Promise.all(refresh);
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Pack Split could not be checked.");
    expect(host.textContent).not.toContain("12.50 USDC");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    stop();
  }
});

it.each(["packs", "splitPrices", "revision"] as const)(
  "updates the Split offer when %s expires or changes",
  async (read) => {
    config.network = "devnet";
    vi.useFakeTimers();
    const host = document.createElement("div");
    const root = createRoot(host);
    let refreshing = false;
    const stop = answerFetch((url) => {
      if (refreshing && read === "packs" && url === "/api/packs") return "pending";
      if (refreshing && read === "splitPrices" && url.startsWith("/api/split/prices")) return "pending";
      if (refreshing && read === "revision" && url.startsWith("/api/checkout/pages"))
        return {
          json: {
            ...studioDesign,
            revision: 2,
            draft: {
              ...studioDesign.draft,
              mint: checkoutBonk.mint,
              packs: ["eionepiece_25"],
              actions: { split: false },
            },
          },
        };
      return gamesAnswer("cheaper", undefined, url);
    });
    const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    try {
      window.history.replaceState(null, "", gamesPath(checkoutBonk.mint, "eionepiece_25"));
      await act(async () => root.render(<Games mint={checkoutBonk.mint} />));
      await tick(10);
      const offer = () => host.querySelector('a[href*="/split?"]');
      expect(offer()).toBeTruthy();
      refreshing = true;
      const windowMs = read === "packs" ? SHOWN_FOR.packs : SHOWN_FOR.splitPrices;
      await tick(windowMs);
      if (read === "revision") {
        expect(offer()?.getAttribute("href")).toContain("design=legacy.2&source=button");
        return;
      }
      expect(offer()).toBeTruthy();
      expect(host.textContent).toContain("12.50 USDC");
      await tick(windowMs);
      expect(offer()).toBeNull();
      expect(host.textContent).not.toContain("12.50 USDC");
      expect(host.textContent).toContain(read === "packs" ? "Prices unavailable" : "Checking");
      if (read === "packs") expect(host.textContent).not.toContain("37.50 USDC");
    } finally {
      act(() => root.unmount());
      stop();
      vi.useRealTimers();
    }
  },
);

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
  const offered = (page: typeof published | null) =>
    gamesFor({
      network: "devnet",
      mint: checkoutBonk.mint,
      page,
      selected: code,
      catalog: home.packs as Pack[],
      policy: modePolicy,
      stale: false,
      questions: [
        { id: "grade", title: "Grade?", answers: [{ label: "PSA 10", price: "12500000", odds: 0.5 }] },
      ],
    })[1];
  const queryOf = (page: typeof published | null) =>
    Object.fromEntries(new URL(offered(page).href ?? "", location.href).searchParams);
  const query = queryOf(published);
  const open = () => Split({ params: Promise.resolve({ code }), searchParams: Promise.resolve(query) });
  await expect(open()).resolves.toMatchObject({
    props: { code, context: { mint: checkoutBonk.mint, source: "button" } },
  });
  query.design = "legacy.2";
  await expect(open()).rejects.toThrow("NEXT_REDIRECT");
  // Nobody has claimed the page: the same link, with no design to name.
  Object.assign(query, queryOf(null));
  await expect(open()).rejects.toThrow("NEXT_REDIRECT");
  for (const unclaimed of [null, undefined]) {
    vi.mocked(canonicalPage).mockResolvedValue(unclaimed as undefined);
    await expect(open()).resolves.toMatchObject({
      props: { context: { mint: checkoutBonk.mint, page: "", revision: 0, source: "button" } },
    });
  }
});

it("composes each Game from the token Packs and the selected Pack’s first pulls", async () => {
  config.network = "devnet";
  const host = document.createElement("div");
  const root = createRoot(host);
  const reads: string[] = [];
  const stop = answerFetch((url) => {
    reads.push(url);
    return gamesAnswer("cheaper", undefined, url);
  });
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
    const game = (name: string) => host.querySelector(`article[aria-label="${name}"]`) as HTMLElement;
    const room = game("Mystery Pack Rooms");
    const split = game("Pack Split");
    const battle = game("Pack Battles");
    const destination = (game: Element, name: string) =>
      [...game.querySelectorAll("a")].find((a) => a.textContent === name)?.getAttribute("href");
    expect(destination(room, "Start a room")).toBe(href);
    const splitUrl = `/packs/eionepiece_25/split?token=${mint}&design=legacy.1&source=button`;
    expect(destination(split, "See Pack Split")).toBe(splitUrl);
    expect(battle.querySelector("a, button")).toBeNull();
    expect(battle.textContent).toContain("Not open yet");
    expect(room.textContent).toContain("Entry 37.50 USDC");
    expect(split.textContent).toContain("Entry from 12.50 USDC");
    expect(battle.textContent).toContain("Entry 25.00 USDC");
    expect(reads.filter((url) => url.startsWith("/api/packs/"))).toEqual([
      "/api/packs/eionepiece_25?view=pulls",
    ]);
    const pictures = (card: Element) =>
      Array.from(card.querySelectorAll("img"), (img) => img.getAttribute("src"));
    const low = pouchArtUrl(25, "One Piece");
    expect(pictures(room)).toEqual([low, pouchArtUrl(50, "One Piece")]);
    expect(pictures(split)).toEqual([low, low, low, low]);
    for (const card of [room, split]) {
      const logos = Array.from(card.querySelectorAll("svg image"), (logo) => logo.getAttribute("href"));
      expect(logos).toEqual(Array(card === room ? 2 : 4).fill(checkoutBonk.image));
    }
    expect(pictures(battle)).toEqual(["/dev/games/one-piece-1.webp", "/dev/games/one-piece-2.webp"]);
    const broken = battle.querySelector("img");
    await act(async () => {
      broken?.dispatchEvent(new Event("error"));
    });
    expect(battle.querySelectorAll(".sk")).toHaveLength(1);
    expect(battle.querySelectorAll("img")).toHaveLength(1);
    expect(battle.querySelectorAll(".game-slab")).toHaveLength(2);
    expect(room.querySelectorAll("canvas")).toHaveLength(2);
    expect(split.querySelectorAll("canvas")).toHaveLength(1);
    expect(battle.querySelectorAll("canvas")).toHaveLength(1);
    for (const image of host.querySelectorAll("article img")) {
      expect(image.closest('[aria-hidden="true"]')).toBeTruthy();
      expect(image.getAttribute("alt")).toBe("");
    }
  } finally {
    act(() => root.unmount());
    stop();
  }
});
it.each([
  { images: ["a", "a", "b"], expected: ["a", "b"] },
  { images: ["a"], expected: ["a", "a"] },
])("uses distinct Battle pictures, repeating only a lone pull ($images)", async ({ images, expected }) => {
  config.network = "devnet";
  const host = document.createElement("div");
  const root = createRoot(host);
  const stop = answerFetch((url) =>
    url.startsWith("/api/packs/")
      ? { json: { items: images.map((image, i) => ({ address: String(i), image: `/pull/${image}` })) } }
      : gamesAnswer("cheaper", undefined, url),
  );
  try {
    window.history.replaceState(null, "", gamesPath(checkoutBonk.mint, "eionepiece_25"));
    await act(async () => root.render(<Games mint={checkoutBonk.mint} />));
    const battle = host.querySelector('article[aria-label="Pack Battles"]');
    const slabs = Array.from(battle?.querySelectorAll('img[src^="/pull/"]') ?? []);
    expect(slabs.map((img) => img.getAttribute("src"))).toEqual(expected.map((image) => `/pull/${image}`));
    expect(battle?.querySelectorAll(".sk")).toHaveLength(2);
    await act(async () => {
      for (const slab of slabs) slab.dispatchEvent(new Event("load"));
    });
    expect(battle?.querySelectorAll(".sk")).toHaveLength(0);
  } finally {
    act(() => root.unmount());
    stop();
  }
});
const gameNames = ["Mystery Pack Rooms", "Pack Split", "Pack Battles"];
it.each([
  { state: "cheaper", pair: true },
  { state: "cheaper", pair: false },
  { state: "automatic", pair: true },
  { state: "changed", pair: true },
])(
  "keeps the Pack heading and shows every Game, side by side only on desktop ($state, pair $pair)",
  async ({ state, pair }) => {
    config.network = "devnet";
    const host = document.createElement("div");
    const root = createRoot(host);
    const stop = answerFetch((url) => gamesAnswer(state, undefined, url));
    try {
      window.history.replaceState(
        null,
        "",
        gamesPath(checkoutBonk.mint, state === "changed" ? "onepiece_50" : "eionepiece_25"),
      );
      if (!pair)
        root.client.setQueryData(
          ["packs"],
          home.packs.filter((pack) => pack.category.id !== "onepiece" || pack.price === 25),
        );
      await act(async () => root.render(<Games mint={checkoutBonk.mint} />));
      const css =
        readFileSync("src/app/globals.css", "utf8") + readFileSync("src/components/tokens/games.css", "utf8");
      for (const width of [360, 390, 800, 900, 1440]) {
        const viewport = new Window({ width, height: 844 });
        try {
          const doc = viewport.document;
          doc.head.innerHTML = `<style>${css}</style>`;
          doc.body.innerHTML = host.innerHTML;
          const back = doc.querySelector("main > a");
          if (!back) throw Error("Missing Back link");
          const style = viewport.getComputedStyle(back);
          expect(style.justifyContent).toBe("flex-start");
          expect(style.paddingLeft).toBe("12px");
          expect(style.paddingRight).toBe("12px");
          expect(Number.parseFloat(style.marginLeft) + 12).toBe(width >= 900 ? 16 : 12);
          const pack = doc.querySelector("section h2");
          if (!pack) throw Error("Missing Pack heading");
          expect(pack.textContent?.replace(/\s+/g, " ")).toBe(
            state === "changed" ? "One Piece Fair Wind · $50" : "One Piece Calm Sea · $25",
          );
          expect(viewport.getComputedStyle(pack).whiteSpace).not.toBe("nowrap");
          const panels = [...doc.querySelectorAll("article")].filter(
            (panel) => viewport.getComputedStyle(panel).display !== "none",
          );
          if (!pair)
            expect(panels[0].textContent).toContain(
              "This Game needs a second Pack price in this collection.",
            );
          expect(panels.map((panel) => panel.getAttribute("aria-label"))).toEqual(gameNames);
          for (const panel of panels) {
            expect(viewport.getComputedStyle(panel).flexDirection === "column").toBe(width >= 900);
          }
        } finally {
          await viewport.happyDOM.close();
        }
      }
    } finally {
      act(() => root.unmount());
      stop();
    }
  },
);

it("reports failed token and page reads once and retries both together", async () => {
  config.network = "devnet";
  const host = document.createElement("div");
  const root = createRoot(host);
  let failed = true;
  const stop = answerFetch((url) => gamesAnswer(failed ? "failed" : "cheaper", undefined, url));
  try {
    window.history.replaceState(null, "", gamesPath(checkoutBonk.mint, "eionepiece_25"));
    await act(async () => root.render(<Games mint={checkoutBonk.mint} />));
    expect(host.querySelectorAll('[role="alert"]')).toHaveLength(1);
    expect(host.querySelector('article[aria-label="Pack Split"]')?.textContent).toContain(
      "Could not be checked",
    );
    const retries = [...host.querySelectorAll("button")].filter((button) =>
      /retry|try again/i.test(button.textContent ?? ""),
    );
    expect(retries).toHaveLength(1);
    expect(retries[0].closest("article")).toBeNull();
    failed = false;
    await act(async () => retries[0].click());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.textContent).toContain("BONK");
    expect(host.textContent).toContain("Entry from 12.50 USDC");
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
      expect(rootHost.textContent).not.toContain("12.50 USDC");
      fail = false;
      await act(async () =>
        [...rootHost.querySelectorAll("button")].find((b) => b.textContent === "Try again")?.click(),
      );
      expect(rootHost.textContent).toContain("Multiplayer games from 12.50 USDC");
    } finally {
      act(() => root.unmount());
      stop();
    }
  },
);

it("keeps Play together price-free even on a published page offering Split", async () => {
  config.network = "devnet";
  const host = document.createElement("div");
  const root = createRoot(host);
  const reads: string[] = [];
  const stop = answerFetch((url) => {
    reads.push(url);
    return gamesAnswer("cheaper", undefined, url);
  });
  const code = "eionepiece_25";
  const page = {
    ...studioDesign,
    draft: { ...studioDesign.draft, layout: "Default" as const, packs: [code] },
  };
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
    await act(async () =>
      root.render(
        <Shelf
          mint={checkoutBonk.mint}
          page={page}
          packs={home.packs.filter((p) => p.code === code) as Pack[]}
          seal={{}}
          payments={ripPayments()}
          checkingMissing={false}
        />,
      ),
    );
    expect(host.querySelector('a[href*="/games?"] .split-card-line')?.textContent).toBe("Multiplayer games");
    expect(reads.some((url) => url.startsWith("/api/packs/"))).toBe(true);
    expect(reads.filter((url) => url === "/api/packs" || url.startsWith("/api/split/prices"))).toEqual([]);
  } finally {
    act(() => root.unmount());
    stop();
    vi.unstubAllGlobals();
  }
});

it("loads only nearby Compare art and returns focus to the Pack opened from a different row", async () => {
  config.network = "devnet";
  const { mint } = checkoutBonk;
  const codes = ["eionepiece_25", "onepiece_50"];
  const packs = codes.map((code) => home.packs.find((p) => p.code === code)) as Pack[];
  const page = {
    ...studioDesign,
    draft: { ...studioDesign.draft, layout: "Compare" as const, packs: codes },
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const payments = ripPayments();
  const reads: string[] = [];
  const stop = answerFetch((url) => {
    reads.push(url);
    return gamesAnswer("cheaper", undefined, url);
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
          <Shelf
            mint={mint}
            packs={packs}
            page={page}
            payments={payments}
            checkingMissing={false}
            seal={{}}
          />
        )}
      </RouterContext.Provider>,
    );
  const second = () => host.querySelector<HTMLAnchorElement>(`a[href="${gamesPath(mint, codes[1])}"]`);
  try {
    vi.stubGlobal(
      "IntersectionObserver",
      class extends IntersectionObserver {
        constructor(private notify: IntersectionObserverCallback) {
          super(notify);
        }
        override observe(target: Element) {
          this.notify([{ target, isIntersecting: target === second() } as IntersectionObserverEntry], this);
        }
      },
    );
    window.history.replaceState(null, "", mintPath(mint, codes[0]));
    await act(async () => render());
    const link = second();
    if (!link) throw Error("Missing second row Games link");
    expect(reads.filter((url) => url.startsWith("/api/packs/")).map((url) => url.split("?")[0])).toEqual([
      `/api/packs/${codes[1]}`,
    ]);
    link.focus();
    await act(async () => link.click());
    expect(location.search).toBe(`?pack=${codes[1]}`);
    await act(async () => host.querySelector<HTMLAnchorElement>("main > a")?.click());
    expect(document.activeElement).toBe(second());
    expect(location.pathname + location.search).toBe(mintPath(mint, codes[1]));
  } finally {
    act(() => root.unmount());
    host.remove();
    stop();
    vi.unstubAllGlobals();
  }
});
