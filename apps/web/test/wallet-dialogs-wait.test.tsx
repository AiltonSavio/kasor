// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ connectOpen: false, accountOpen: false, loaded: [] as string[] }));
vi.mock("../src/components/WalletContext", () => ({ useWallet: () => state }));
vi.mock("../src/components/ConnectDialog", () => {
  state.loaded.push("connect");
  return { ConnectDialog: () => <p>connect {String(state.connectOpen)}</p> };
});
vi.mock("../src/components/AccountDialog", () => {
  state.loaded.push("account");
  return { AccountDialog: () => <p>account {String(state.accountOpen)}</p> };
});

const { WalletDialogs } = await import("../src/components/WalletDialogs");

afterEach(() => vi.unstubAllGlobals());

it("loads the connect and account dialogs only when each first opens, and keeps them for their closing", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const draw = () => act(async () => root.render(<WalletDialogs />));
  await draw();
  expect(state.loaded).toEqual([]);
  expect(node.textContent).toBe("");
  state.connectOpen = true;
  await draw();
  expect(state.loaded).toEqual(["connect"]);
  state.connectOpen = false;
  await draw();
  expect(node.textContent).toBe("connect false");
  state.accountOpen = true;
  await draw();
  expect(state.loaded).toEqual(["connect", "account"]);
  expect(node.textContent).toBe("connect falseaccount true");
  act(() => root.unmount());
});
