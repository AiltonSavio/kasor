// @vitest-environment happy-dom
import { act } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRoot, type Root, withData } from "./helpers/dataRoot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
vi.mock("../src/components/SiteHeader", () => ({ SiteHeader: () => null }));

function parse(html: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host;
}

let host: HTMLElement | undefined;
let root: Root | undefined;
beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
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
    sessionStorage.setItem("kasor:pack", "pokemon_50");
    window.history.replaceState(null, "", url);
    const { default: Page } = await import("../src/app/page");
    const element = await Page();
    host = parse(renderToString(withData(element)));
    expect(host.textContent).toContain("Find a token");
    expect(host.querySelector("input")?.value).toBe(
      new URL(url, window.location.origin).searchParams.get("q") ?? "",
    );
    expect(host.querySelector(".carousel-item, .rip, .home-markets, a[href^='/predictions']")).toBeNull();
    expect(host.querySelector('a[href="/token-pack/preview"]')).toBeTruthy();
  },
);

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
  const shown = () => node.querySelector(`nav a[href="/tokens/${coin.mint}"]`);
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

it.each(["", "?pack=pokemon_25&details=1"])(
  "paints the token wait directly on its path %s",
  async (search) => {
    const mint = "So11111111111111111111111111111111111111112";
    window.history.replaceState(null, "", `/tokens/${mint}${search}`);
    const { default: Token } = await import("../src/app/tokens/[mint]/page");
    const element = await Token({
      params: Promise.resolve({ mint }),
      searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(search))),
    });
    host = parse(renderToString(withData(element)));
    expect(host.querySelector(".sk-token-packs")).toBeTruthy();
    expect(Boolean(host.querySelector(".mint-pack"))).toBe(Boolean(search));
    expect(host.textContent).not.toContain("Find a token");
  },
);
