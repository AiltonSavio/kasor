// @vitest-environment happy-dom
// Disconnect in Kasor is a disconnect for the wallet too. Mobile Wallet Adapter keeps the approval it was given: left alone,
// the next tap on its row would hand back the same account without opening the wallet app, so a Player could not switch
// account or wallet. The same goes for choosing another wallet over the connected one.
import type { Address } from "@solana/kit";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWallet, WalletProvider } from "../src/components/WalletContext";
import type { AppWallet } from "../src/lib/wallet/types";

vi.mock("../src/lib/wallet/dev", () => ({
  DEV_WALLET_ENABLED: false,
  connectDevWallet: async () => undefined,
}));

const wallet = (name: string, disconnect?: () => Promise<void>): AppWallet => ({
  name,
  address: "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP" as Address,
  signTransaction: async (t) => t,
  disconnect,
});

let host: HTMLElement;
let root: Root;
let seen: ReturnType<typeof useWallet>;

function Grab() {
  seen = useWallet();
  return null;
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <WalletProvider>
        <Grab />
      </WalletProvider>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("leaving a connected wallet", () => {
  it("Disconnect tells the wallet", async () => {
    const told = vi.fn(async () => {});
    await act(async () => seen.chooseWallet(wallet("Mobile Wallet Adapter", told)));
    await act(async () => seen.chooseWallet(undefined));
    expect(told).toHaveBeenCalledTimes(1);
    expect(seen.wallet).toBeUndefined();
  });

  it("choosing another wallet tells the one it replaces, not the new one", async () => {
    const first = vi.fn(async () => {});
    const second = vi.fn(async () => {});
    await act(async () => seen.chooseWallet(wallet("Mobile Wallet Adapter", first)));
    await act(async () => seen.chooseWallet(wallet("Phantom", second)));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it("still disconnects when the wallet's own disconnect fails, or it has none", async () => {
    await act(async () =>
      seen.chooseWallet(wallet("Mobile Wallet Adapter", () => Promise.reject(new Error("gone")))),
    );
    await act(async () => seen.chooseWallet(undefined));
    expect(seen.wallet).toBeUndefined();
    await act(async () => seen.chooseWallet(wallet("Old")));
    await act(async () => seen.chooseWallet(undefined));
    expect(seen.wallet).toBeUndefined();
  });
});
