// @vitest-environment happy-dom
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useWallet, WalletProvider } from "../src/components/WalletContext";
import { loansRead } from "../src/lib/data/cards";
import { DataProvider, SaveVisit } from "../src/lib/data/DataProvider";
import { packListRead } from "../src/lib/data/packs";
import { SAVED_VERSION, SAVED_WALLET, saveVisit } from "../src/lib/data/savedVisit";
import type { AppWallet } from "../src/lib/wallet/types";
import { WALLET_ADDRESS_KEY } from "../src/lib/walletHint";

const standard = vi.hoisted(() => ({ answer: "unanswered" as "unanswered" | undefined }));
vi.mock("../src/lib/wallet/standard", async (original) => ({
  ...(await original<typeof import("../src/lib/wallet/standard")>()),
  reconnectStandardWallet: async () => standard.answer,
}));

const ANA = "4swUjH2vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z5TKWhR";
const BEN = "6QSroYNs2J3m3AiN4urVqUseFGMxmsyvbCBeoLYSgMjD";
const walletOf = (address: string) => ({ address, name: "Fixture" }) as unknown as AppWallet;

let page: { client: QueryClient; choose: (w: AppWallet | undefined) => void };
function Probe() {
  const client = useQueryClient();
  const { chooseWallet } = useWallet();
  page = { client, choose: chooseWallet };
  return null;
}

let root: ReturnType<typeof createRoot> | undefined;
const open = () =>
  act(async () => {
    root = createRoot(document.createElement("div"));
    root.render(
      <DataProvider>
        <WalletProvider>
          <SaveVisit />
          <Probe />
        </WalletProvider>
      </DataProvider>,
    );
  });
const leave = () => act(() => window.dispatchEvent(new Event("pagehide")));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
});

it("keeps Ana's Cards on the device while she is connected, and removes them when she disconnects", async () => {
  await open();
  act(() => page.choose(walletOf(ANA)));
  act(() => page.client.setQueryData(loansRead(ANA).queryKey, []));
  leave();
  expect(localStorage.getItem(SAVED_WALLET)).toContain(ANA);

  act(() => page.choose(undefined));
  expect(localStorage.getItem(SAVED_WALLET)).toBeNull();
  leave();
  expect(localStorage.getItem(SAVED_WALLET)).toBeNull();
});

it("removes Ana's copy as soon as Ben is chosen instead", async () => {
  await open();
  act(() => page.choose(walletOf(ANA)));
  act(() => page.client.setQueryData(loansRead(ANA).queryKey, []));
  leave();
  act(() => page.choose(walletOf(BEN)));
  expect(localStorage.getItem(SAVED_WALLET) ?? "").not.toContain(ANA);
});

it("shows the returning wallet's last visit from the first draw after the page loads", async () => {
  const last = new (await import("@tanstack/react-query")).QueryClient();
  last.setQueryData(packListRead().queryKey, [], { updatedAt: Date.now() - 60_000 });
  last.setQueryData(loansRead(ANA).queryKey, [], { updatedAt: Date.now() - 60_000 });
  saveVisit(last, localStorage, { version: SAVED_VERSION, owner: ANA });
  // A browser wallet that is remembered, still being asked for its account.
  localStorage.setItem("kasor:wallet", "standard:Nowhere");
  localStorage.setItem(WALLET_ADDRESS_KEY, ANA);

  await open();
  expect(page.client.getQueryData(loansRead(ANA).queryKey)).toEqual([]);
  expect(page.client.getQueryData(packListRead().queryKey)).toEqual([]);
});

it("keeps the copy of a remembered wallet that did not answer on this load, and drops one that no longer trusts the site", async () => {
  for (const [answer, kept] of [
    ["unanswered", true],
    [undefined, false],
  ] as const) {
    standard.answer = answer;
    const last = new (await import("@tanstack/react-query")).QueryClient();
    last.setQueryData(loansRead(ANA).queryKey, [], { updatedAt: Date.now() - 60_000 });
    saveVisit(last, localStorage, { version: SAVED_VERSION, owner: ANA });
    localStorage.setItem("kasor:wallet", "standard:Phantom");
    localStorage.setItem(WALLET_ADDRESS_KEY, ANA);
    await open();
    leave();
    expect(localStorage.getItem(SAVED_WALLET)?.includes(ANA) ?? false).toBe(kept);
    act(() => root?.unmount());
    root = undefined;
  }
});

it("saves nothing of Ana's from a tab still connected after she disconnected in another", async () => {
  await open();
  act(() => page.choose(walletOf(ANA)));
  act(() => page.client.setQueryData(loansRead(ANA).queryKey, []));
  leave();
  // Disconnect in another tab: the device forgets her address and her copy.
  localStorage.removeItem(WALLET_ADDRESS_KEY);
  localStorage.removeItem(SAVED_WALLET);
  leave();
  expect(localStorage.getItem(SAVED_WALLET)).toBeNull();
});
