// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, expect, it, vi } from "vitest";
import Pages from "@/app/token-pack/pages/page";
import { createRoot } from "./helpers/dataRoot";

const state = vi.hoisted(() => ({
  wallet: undefined as { address: string } | undefined,
  restoring: false,
  replace: vi.fn(),
  openConnect: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: state.replace }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/WalletContext", () => ({
  useWallet: () => ({ wallet: state.wallet, restoring: state.restoring, openConnect: state.openConnect }),
}));
vi.mock("@/components/SiteHeader", () => ({ SiteHeader: () => null }));
vi.mock("@/components/tokens/Creator", () => ({ MyPages: () => <p>Your communities</p> }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const host = document.createElement("div");
afterEach(() => {
  state.wallet = undefined;
  state.restoring = false;
  state.replace.mockReset();
  state.openConnect.mockReset();
});

it("sends a visitor with no wallet to the home screen, without asking them to connect", async () => {
  const root = createRoot(host);
  await act(async () => root.render(<Pages />));
  expect(state.replace).toHaveBeenCalledExactlyOnceWith("/");
  expect(state.openConnect).not.toHaveBeenCalled();
  expect(host.textContent).toBe("");
  await act(async () => root.unmount());
});

it("waits for a remembered wallet to come back before deciding", async () => {
  state.restoring = true;
  const root = createRoot(host);
  await act(async () => root.render(<Pages />));
  expect(state.replace).not.toHaveBeenCalled();
  state.restoring = false;
  state.wallet = { address: "ben" };
  await act(async () => root.render(<Pages />));
  expect(state.replace).not.toHaveBeenCalled();
  expect(host.textContent).toBe("Your communities");
  await act(async () => root.unmount());
});

it("leaves for the home screen when the wallet disconnects", async () => {
  state.wallet = { address: "ben" };
  const root = createRoot(host);
  await act(async () => root.render(<Pages />));
  expect(host.textContent).toBe("Your communities");
  state.wallet = undefined;
  await act(async () => root.render(<Pages />));
  expect(state.replace).toHaveBeenCalledExactlyOnceWith("/");
  expect(host.textContent).toBe("");
  await act(async () => root.unmount());
});
