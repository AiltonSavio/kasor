// @vitest-environment happy-dom
import { act } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAST_PACK_COOKIE, rememberPack } from "../src/lib/lastPack";
import { candidates, type Pack, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";
import { createRoot, hydrateRoot, type Root, withData } from "./helpers/dataRoot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  packs: undefined as Pack[] | undefined,
  cookie: undefined as string | undefined,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("../src/components/WalletContext", () => ({
  useWallet: () => ({
    wallet: undefined,
    openConnect: () => undefined,
    fundedTick: 0,
    setStarterFor: () => undefined,
  }),
}));
vi.mock("../src/components/GuideProvider", () => ({ useGuide: () => ({}) }));
vi.mock("../src/components/RipProvider", () => ({ useRip: () => ({}) }));
vi.mock("../src/components/rip3d/Rip3D", () => ({ preloadRip3D: () => Promise.resolve() }));
vi.mock("../src/lib/packFace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/packFace")>()),
  packFaceUrl: () => Promise.resolve(""),
}));
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));

const all = candidates(parseMachines(machines));
const pokemon = all.filter((p) => p.category.chip === "pokemon");
const other = all.find((p) => p.category.chip !== "pokemon") as Pack;

async function firstHtml(search: Record<string, string> = {}) {
  const query = new URLSearchParams(search).toString();
  window.history.replaceState(null, "", query ? `/?${query}` : "/");
  const { App } = await import("../src/components/App");
  const element = <App initialPacks={state.packs} catalogueAge={state.packs && 0} lastPack={state.cookie} />;
  return { element, html: renderToString(withData(element)) };
}

function parse(html: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

function slots(host: HTMLElement) {
  return [...host.querySelectorAll<HTMLElement>(".carousel-item")].map((el) => {
    const t = el.style.transform;
    return {
      at: Number(/var\(--step\) \* (-?[\d.]+)\)/.exec(t)?.[1]),
      scale: Number(/scale\(([\d.]+)\)/.exec(t)?.[1]),
      z: Number(el.style.zIndex),
      shown: el.style.visibility !== "hidden",
      selected: el.querySelector(".pack-lift.selected") !== null,
    };
  });
}

const title = (host: HTMLElement) => host.querySelector(".pack-info .pack-title")?.textContent;

let host: HTMLElement | undefined;
let root: Root | undefined;
beforeEach(() => {
  sessionStorage.clear();
  state.packs = all;
  state.cookie = undefined;
  // biome-ignore lint/suspicious/noDocumentCookie: the browser's own cookie jar is what the page reads; each test starts it empty
  document.cookie = `${LAST_PACK_COOKIE}=; max-age=0; path=/`;
  window.history.replaceState(null, "", "/");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url === "/api/packs" ? Response.json({ packs: all }) : new Response("", { status: 503 }),
    ),
  );
});
afterEach(() => {
  if (root) act(() => root?.unmount());
  root = undefined;
  host?.remove();
  host = undefined;
  vi.unstubAllGlobals();
});

it.each(["/", "/?c=pokemon&pack=pokemon_25", "/?q=Bonk"])(
  "renders token discovery on %s despite a remembered Pack",
  async (url) => {
    rememberPack(other.code);
    window.history.replaceState(null, "", url);
    const { default: Page } = await import("../src/app/page");
    const element = await Page();
    host = parse(renderToString(withData(element)));
    expect(host.textContent).toContain("Find a token");
    expect(host.querySelector("input")?.value).toBe(
      new URL(url, window.location.origin).searchParams.get("q") ?? "",
    );
    expect(host.querySelector(".carousel-item, .rip")).toBeNull();
    expect(host.querySelector('a[href="/token-pack/preview"]')).toBeTruthy();
  },
);

describe("the standalone carousel fixture's first HTML", () => {
  it("has the first pack's title and its carousel with that pack in the middle, the others beside it", async () => {
    const { html } = await firstHtml();
    host = parse(html);
    expect(title(host)).toBe(all[0]?.name);
    expect(host.querySelector(".sk-packs")).toBeNull();
    expect(host.querySelector(".selected .pack-face > img")?.getAttribute("src")).toMatch(
      /^\/packs\/token\//,
    );
    expect(host.querySelector(".selected .pack-face text")?.textContent).toBe("KASOR");
    const s = slots(host);
    const chosen = s.filter((x) => x.selected);
    expect(chosen).toEqual([{ at: 0, scale: 1, z: 100, shown: true, selected: true }]);
    const shown = s.filter((x) => x.shown);
    const others = shown.filter((x) => !x.selected);
    expect(others.length).toBeGreaterThan(0);
    for (const o of others) {
      expect(o.at).toBeGreaterThan(0);
      expect(o.scale).toBeLessThan(1);
      expect(o.z).toBeLessThan(100);
    }
    expect(new Set(shown.map((x) => x.at)).size).toBe(shown.length);
  });

  it("falls back to the skeleton when the server has no pack list yet", async () => {
    state.packs = undefined;
    const { html } = await firstHtml();
    host = parse(html);
    expect(host.querySelector(".sk-packs")).not.toBeNull();
    expect(host.querySelector(".carousel-item[data-pack]")).toBeNull();
  });
});

describe("the Player's own choice is in the first HTML, and nothing changes after hydration", () => {
  async function hydrate(search: Record<string, string>, tabPack = other.code) {
    sessionStorage.setItem("kasor:pack", tabPack);
    const { element, html } = await firstHtml(search);
    host = parse(html);
    const before = { title: title(host), slots: slots(host) };
    const errors: unknown[] = [];
    await act(async () => {
      root = hydrateRoot(host as HTMLElement, element, { onRecoverableError: (e) => errors.push(e) });
    });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    return {
      before,
      after: { title: title(host as HTMLElement), slots: slots(host as HTMLElement) },
      errors,
    };
  }

  it("the last pack in the request's cookie, whatever this tab remembers", async () => {
    const last = all[3] as Pack;
    state.cookie = last.code;
    const { before, after, errors } = await hydrate({});
    expect(before.title).toBe(last.name);
    expect(after).toEqual(before);
    expect(errors).toEqual([]);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContain("/api/packs");
  });

  it("the chip in the address, with the last pack inside it", async () => {
    const last = pokemon[1] as Pack;
    state.cookie = last.code;
    const { before, after, errors } = await hydrate({ c: "pokemon" });
    expect(before.title).toBe(last.name);
    expect(host?.querySelector(".btn.chip.on")?.textContent).toMatch(/Pok/);
    expect(after).toEqual(before);
    expect(errors).toEqual([]);
  });

  it("the chip in the address with a last pack of another chip: the chip's first pack", async () => {
    state.cookie = other.code;
    const { before, after, errors } = await hydrate({ c: "pokemon" });
    expect(before.title).toBe(pokemon[0]?.name);
    expect(after).toEqual(before);
    expect(errors).toEqual([]);
  });
});

// Spec review, 2026-11-30: Next's router hands back the page as first drawn on Back, with its first pack list and the cookie
// another tab may have moved since. A later mount is not a first paint: it keeps the supplied list and opens on this tab's pack.
describe("Back to the carousel fixture", () => {
  it("opens on the pack this tab last looked at, and uses the list the page already has", async () => {
    state.cookie = all[0]?.code;
    const { element, html } = await firstHtml();
    host = parse(html);
    await act(async () => {
      root = hydrateRoot(host as HTMLElement, element);
    });
    act(() => root?.unmount());
    host.remove();
    const opened = all[2] as Pack;
    rememberPack(opened.code);
    rememberPack(other.code);
    sessionStorage.setItem("kasor:pack", opened.code);
    vi.mocked(fetch).mockClear();
    host = document.createElement("div");
    document.body.append(host);
    await act(async () => {
      root = createRoot(host as HTMLElement);
      root.render(element);
    });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(title(host)).toBe(opened.name);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContain("/api/packs");
  });
});

it("does not ask for the pack list on arrival when the phone's clock is five minutes ahead of the server's", async () => {
  const serverNow = Date.now() + 3_600_000;
  const clock = vi.spyOn(Date, "now").mockReturnValue(serverNow);
  try {
    const { element, html } = await firstHtml();
    host = parse(html);
    clock.mockReturnValue(serverNow + 300_000);
    vi.mocked(fetch).mockClear();
    await act(async () => {
      root = hydrateRoot(host as HTMLElement, element);
    });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).not.toContain("/api/packs");
  } finally {
    clock.mockRestore();
  }
});

it("keeps Rip available without repeating the tier odds while lending is unconfirmed", async () => {
  const { html } = await firstHtml();
  host = parse(html);
  expect(host.querySelector(".pack-info")?.textContent).not.toContain("Borrow up to");
  expect(host.querySelector(".pack-info")?.textContent).not.toContain("Common odds");
  expect(host.querySelector(".pack-info .rip")).toBeTruthy();
});

it("keeps the last confirmed Borrow answer through a failed refresh and honors an explicit off", async () => {
  const { newDataClient } = await import("../src/lib/data/client");
  const { borrowingAvailableRead } = await import("../src/lib/data/limits");
  const client = newDataClient();
  const read = { ...borrowingAvailableRead(), staleTime: 0 };
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ borrowing: true }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ borrowing: false })),
  );
  expect(await client.fetchQuery(read)).toBe(true);
  await client.prefetchQuery(read);
  expect(client.getQueryData(read.queryKey)).toBe(true);
  expect(await client.fetchQuery(read)).toBe(false);
  client.clear();
});

it("keeps the last Solana trends visible when refreshing them fails", async () => {
  const { default: Page } = await import("../src/app/page");
  const element = await Page();
  const coin = { mint: "So11111111111111111111111111111111111111112", name: "Solana", symbol: "SOL" };
  const fetchTrends = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ coins: [{ ...coin, range: { state: "measured", coin } }] }))
    .mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", (url: string) =>
    url === "/api/coins/trending" ? fetchTrends() : Promise.resolve(Response.json({ mostOpened: [] })),
  );
  const node = parse("");
  host = node;
  const view = createRoot(node);
  root = view;
  await act(async () => view.render(element));
  const shown = () => node.querySelector(`nav a[href="/?token=${coin.mint}"]`);
  await vi.waitFor(() => expect(shown()).toBeTruthy());
  await act(async () => {
    await view.client.refetchQueries({ type: "active" });
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(fetchTrends).toHaveBeenCalledTimes(2);
  expect(shown()).toBeTruthy();
  expect(node.textContent).toContain("Last saved trends");
});

it("holds the finder back until its trends have arrived, then shows it whole", async () => {
  const { default: Page } = await import("../src/app/page");
  const element = await Page();
  let answerTrends: (r: Response) => void = () => undefined;
  const trends = new Promise<Response>((resolve) => {
    answerTrends = resolve;
  });
  vi.stubGlobal("fetch", (url: string) =>
    url === "/api/coins/trending" ? trends : Promise.resolve(Response.json({ packs: [] })),
  );
  const node = parse("");
  host = node;
  const view = createRoot(node);
  root = view;
  await act(async () => view.render(element));
  const home = () => node.querySelector(".tk-home");
  await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
  expect(home()?.getAttribute("data-ready")).toBe("false");
  expect(home()?.querySelector("#tk-q")).toBeTruthy();
  const coin = { mint: "So11111111111111111111111111111111111111112", name: "Solana", symbol: "SOL" };
  await act(async () => {
    answerTrends(
      Response.json({ coins: [{ ...coin, change24h: 2.44, range: { state: "measured", coin } }] }),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
  await vi.waitFor(() => expect(home()?.getAttribute("data-ready")).toBe("true"));
  expect(home()?.querySelector(".tk-strip")?.textContent).toContain("+2.4%");
});

it("ranks no token by Kasor openings on the home", async () => {
  const { default: Page } = await import("../src/app/page");
  const element = await Page();
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return Response.json({ coins: [] });
  });
  const node = parse("");
  host = node;
  const view = createRoot(node);
  root = view;
  await act(async () => view.render(element));
  await vi.waitFor(() => expect(asked).toContain("/api/coins/trending"));
  expect(node.textContent).not.toMatch(/most opened/i);
  expect(asked).not.toContain("/api/checkout/discovery");
});
