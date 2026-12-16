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
