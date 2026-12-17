// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WalletRedirect } from "@/app/open/[mint]/WalletRedirect";

const listeners = new Set<() => void>();
const wallets: { name: string; chains: string[]; features: object }[] = [];
vi.mock("@wallet-standard/app", () => ({
  getWallets: () => ({
    get: () => wallets,
    on: (event: string, fn: () => void) => {
      expect(event).toBe("register");
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  }),
}));
const path = "/tokens/mint?pack=X&entrance=telegram&details=1";
const replace = vi.fn();
function mount() {
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<WalletRedirect path={path} />));
  return () => act(() => root.unmount());
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("navigator", { userAgent: "iPhone" });
  vi.spyOn(window.location, "replace").mockImplementation(replace);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  replace.mockClear();
  listeners.clear();
  wallets.length = 0;
});
it("redirects for an injected wallet on mount", () => {
  vi.stubGlobal("phantom", {});
  const unmount = mount();
  unmount();
  expect(replace).toHaveBeenCalledWith(path);
});
it("waits through unrelated and adapter registrations, then redirects and removes the listener", () => {
  const unmount = mount();
  const register = (name: string, chain: string) => {
    wallets.push({
      name,
      chains: [chain],
      features: { "standard:connect": {}, "solana:signTransaction": {} },
    });
    for (const fn of listeners) fn();
  };
  register("Other", "eip155:1");
  register("Mobile Wallet Adapter", "solana:mainnet");
  expect(replace).not.toHaveBeenCalled();
  register("Wallet", "solana:mainnet");
  expect(replace).toHaveBeenCalledExactlyOnceWith(path);
  unmount();
  expect(listeners.size).toBe(0);
});
