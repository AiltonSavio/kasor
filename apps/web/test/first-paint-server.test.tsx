// @vitest-environment happy-dom
// Ticket 59: the main page's first HTML carries the pack the Player will see, drawn by the real carousel, so nothing swaps
// when the page's code starts. Measured on 2026-11-29: the skeleton's 5em title gave way to the real one 1 to 3 s later and the
// centred title moved 5 px sideways. An earlier attempt stubbed the carousel out of its test and missed that, before
// hydration, its packs stood stacked at one spot (slots were set only in layout effects); this test renders the real one.
import { act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LAST_PACK_COOKIE, rememberPack } from "../src/lib/lastPack";
import { candidates, type Pack, parseMachines } from "../src/lib/packs";
import machines from "./fixtures/pack-core-machines-devnet.json";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const state = vi.hoisted(() => ({
  packs: undefined as Pack[] | undefined,
  cookie: undefined as string | undefined,
}));

vi.mock("../src/server/packCatalogue", () => ({ packsForFirstPaint: async () => state.packs }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === LAST_PACK_COOKIE && state.cookie !== undefined ? { name, value: state.cookie } : undefined,
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => undefined, prefetch: () => undefined }),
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
  const { default: Page } = await import("../src/app/page");
  const element = await Page();
  return { element, html: renderToString(element) };
}

/** The page as the browser parses the first HTML, before any of its code runs. */
function parse(html: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

/** Each mounted pack's distance from the middle in `--step` units, its scale, and which one is chosen. */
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
    // the pack list answers; anything else (a pack's cards) is unavailable, which the page shows on its own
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

describe("the main page's first HTML", () => {
  it("has the first pack's title and its carousel with that pack in the middle, the others beside it", async () => {
    const { html } = await firstHtml();
    host = parse(html);
    expect(title(host)).toBe(all[0]?.name);
    expect(host.querySelector(".sk-packs")).toBeNull();
    const s = slots(host);
    const chosen = s.filter((x) => x.selected);
    expect(chosen).toEqual([{ at: 0, scale: 1, z: 100, shown: true, selected: true }]);
    // the neighbours in sight stand at their own places, smaller and behind: none on the chosen pack's spot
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
  /** The request's cookie is `state.cookie`; this tab remembers `tabPack`, which a first load must not use. */
  async function hydrate(search: Record<string, string>, tabPack = other.code) {
    sessionStorage.setItem("card-margin:pack", tabPack);
    const { element, html } = await firstHtml(search);
    host = parse(html);
    const before = { title: title(host), slots: slots(host) };
    const errors: unknown[] = [];
    await act(async () => {
      root = hydrateRoot(host as HTMLElement, element, { onRecoverableError: (e) => errors.push(e) });
    });
    // the effects ran and anything they started answered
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
    expect(fetch).not.toHaveBeenCalledWith("/api/packs");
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
// another tab may have moved since. A later mount is not a first paint: it asks for the list again and opens on this tab's pack.
describe("Back to the main page", () => {
  it("opens on the pack this tab last looked at, and reads the list again", async () => {
    state.cookie = all[0]?.code;
    const { element, html } = await firstHtml();
    host = parse(html);
    await act(async () => {
      root = hydrateRoot(host as HTMLElement, element);
    });
    act(() => root?.unmount());
    host.remove();
    // this tab opened another pack's page, and another tab has since moved the shared cookie elsewhere
    const opened = all[2] as Pack;
    rememberPack(opened.code);
    rememberPack(other.code);
    sessionStorage.setItem("card-margin:pack", opened.code);
    vi.mocked(fetch).mockClear();
    host = document.createElement("div");
    document.body.append(host);
    await act(async () => {
      root = createRoot(host as HTMLElement);
      root.render(element);
    });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(title(host)).toBe(opened.name);
    expect(fetch).toHaveBeenCalledWith("/api/packs");
  });
});
