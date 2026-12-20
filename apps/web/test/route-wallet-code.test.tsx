// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "./helpers/dataRoot";

/** What the page has loaded, in order: a wallet module once imported, and the restore once asked. */
const events: string[] = [];
const ADDRESS = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const WALLET_MODULES = ["rpc client", "mobile wallet adapter", "phone wallet prompts"];

/** Watches each wallet module from a fresh module registry: `vi.mock` would keep one test's imports for the next. */
function watchWalletModules() {
  vi.resetModules();
  const watch = (path: string, name: string) =>
    vi.doMock(path, async (original) => {
      events.push(name);
      return original();
    });
  watch("@/lib/chain", "rpc client");
  watch("@solana-mobile/wallet-standard-mobile", "mobile wallet adapter");
  watch("@/lib/wallet/phone", "phone wallet prompts");
  vi.doMock("@/lib/wallet/standard", async (original) => ({
    ...(await original<object>()),
    reconnectStandardWallet: () => {
      events.push("restore");
      return Promise.resolve({
        name: "Phantom",
        address: ADDRESS,
        signTransaction: async (t: Uint8Array) => t,
      });
    },
  }));
}

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => <header /> }));

beforeEach(() => {
  watchWalletModules();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Every read stays unanswered: these tests are about what the page loads, not what it reads.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => undefined)),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  events.length = 0;
});

/** The route's page under the root layout's wallet, as a visit opens it. */
async function openRoute(route: "tokens" | "cards") {
  const { WalletProvider } = await import("@/components/WalletContext");
  const page = route === "tokens" ? await import("@/app/tokens/page") : await import("@/app/cards/page");
  const Page = page.default as () => ReactNode;
  const node = document.createElement("div");
  await act(async () => createRoot(node).render(<WalletProvider>{<Page />}</WalletProvider>));
  return node;
}

describe("with no wallet, a route loads no wallet code", () => {
  it("/tokens shows the list of tokens", async () => {
    const node = await openRoute("tokens");
    expect(node.querySelector(".tk-tokens")).toBeTruthy();
    expect(events.filter((e) => WALLET_MODULES.includes(e))).toEqual([]);
  });

  it("/cards shows no Cards yet and offers to connect", async () => {
    const node = await openRoute("cards");
    expect(node.querySelector(".empty-line")?.textContent).toBe("No Cards yet.");
    expect(events.filter((e) => WALLET_MODULES.includes(e))).toEqual([]);
  });
});

describe("with a remembered wallet", () => {
  it("/cards asks the wallet back at once, then loads what reads its Cards", async () => {
    localStorage.setItem("kasor:wallet", "standard:Phantom");
    localStorage.setItem("kasor:wallet-address", ADDRESS);
    const node = await openRoute("cards");
    await vi.waitFor(() => expect(events).toContain("rpc client"));
    expect(events.indexOf("restore")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("restore")).toBeLessThan(events.indexOf("rpc client"));
    expect(node.querySelector(".empty-line")).toBeNull();
    expect(node.querySelector("h1")?.textContent).toBe("Your Cards");
  });

  it("/cards says so in place when its Cards' code can't be downloaded, and Try again loads the page anew", async () => {
    localStorage.setItem("kasor:wallet", "standard:Phantom");
    localStorage.setItem("kasor:wallet-address", ADDRESS);
    vi.doMock("@/components/YourCards", () => {
      throw new Error("Failed to fetch dynamically imported module");
    });
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const node = await openRoute("cards");
    await vi.waitFor(() => expect(node.querySelector(".in-place")).toBeTruthy());
    expect(node.querySelector(".in-place")?.textContent).toBe("Your Cards can't be shown right now.");
    expect(node.querySelector("h1")?.textContent).toBe("Your Cards");
    const again = [...node.querySelectorAll("button")].find((b) => b.textContent === "Try again");
    await act(async () => again?.click());
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
