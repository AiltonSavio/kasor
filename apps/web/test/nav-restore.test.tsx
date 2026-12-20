// @vitest-environment happy-dom
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TabBar } from "../src/components/Navigation";
import { useWallet, WalletProvider } from "../src/components/WalletContext";

const restore = vi.hoisted(() => ({
  answer: undefined as unknown as (wallet: unknown) => void,
  fail: undefined as unknown as (error: Error) => void,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/lib/wallet/standard", () => ({
  reconnectStandardWallet: () =>
    new Promise((resolve, reject) => {
      restore.answer = resolve;
      restore.fail = reject;
    }),
}));

const ADDRESS = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const push = vi.fn();
const router = { push, prefetch: vi.fn() } as never;
let host: HTMLElement;
let root: Root;
let seen: ReturnType<typeof useWallet>;

function Grab() {
  seen = useWallet();
  return null;
}

async function openWithRememberedWallet() {
  localStorage.setItem("kasor:wallet", "standard:Phantom");
  await act(async () =>
    root.render(
      <AppRouterContext.Provider value={router}>
        <WalletProvider>
          <Grab />
          <TabBar />
        </WalletProvider>
      </AppRouterContext.Provider>,
    ),
  );
}

/** True when the link's own navigation went ahead (nothing stopped the click). */
function tapCommunities() {
  const link = [...host.querySelectorAll("a")].find((a) => a.textContent === "Communities");
  if (!link) throw new Error("no Communities tab");
  const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  act(() => {
    link.dispatchEvent(click);
  });
  return !click.defaultPrevented;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  push.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("Communities tapped during a slow restore goes there once the wallet comes back", async () => {
  await openWithRememberedWallet();
  expect(seen.restoring).toBe(true);
  expect(tapCommunities()).toBe(false);
  await act(async () => restore.answer({ name: "Phantom", address: ADDRESS }));
  expect(seen.wallet?.address).toBe(ADDRESS);
  expect(push).toHaveBeenCalledExactlyOnceWith("/token-pack/pages");
  expect(seen.connectOpen).toBe(false);
});

it("Communities tapped during a restore that fails opens the connect dialog instead of the page", async () => {
  await openWithRememberedWallet();
  expect(tapCommunities()).toBe(false);
  await act(async () => restore.fail(new Error("the wallet no longer trusts the site")));
  expect(seen.restoring).toBe(false);
  expect(seen.wallet).toBeUndefined();
  expect(seen.connectOpen).toBe(true);
  expect(push).not.toHaveBeenCalled();
});
