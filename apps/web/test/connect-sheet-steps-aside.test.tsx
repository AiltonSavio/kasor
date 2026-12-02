// @vitest-environment happy-dom
// Mobile Wallet Adapter draws its own prompts (the local network permission, its spinner, "no wallet found") as plain
// elements on the page, and the connect sheet is a modal dialog: everything outside it is drawn under it and cannot be
// tapped. So while the phone's wallet takes over, the sheet steps aside; if connecting fails, it comes back and says why, once
// the adapter's own prompts are closed.
// The adapter is a stand-in here, whose connect the test settles; `connect-sheet-android.test.tsx` uses the real one.
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectDialog } from "../src/components/ConnectDialog";
import { useWallet, WalletProvider } from "../src/components/WalletContext";
import { DECLINED, NO_PHONE_WALLET } from "../src/lib/rpcRetry";

const ADDRESS = "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP";

const phone = vi.hoisted(() => ({
  settle: undefined as undefined | { resolve: (accounts: unknown[]) => void; reject: (e: unknown) => void },
}));

vi.mock("../src/lib/wallet/dev", () => ({
  DEV_WALLET_ENABLED: false,
  connectDevWallet: async () => undefined,
}));
vi.mock("../src/lib/wallet/mobile", async () => {
  const { getWallets } = await import("@wallet-standard/app");
  const stand: Wallet = {
    version: "1.0.0",
    name: "Mobile Wallet Adapter",
    icon: "data:image/svg+xml;base64,AAA",
    chains: ["solana:devnet"],
    accounts: [],
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: () =>
          new Promise((resolve, reject) => {
            phone.settle = { resolve: (accounts) => resolve({ accounts }), reject };
          }),
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: [0],
        signTransaction: async () => [],
      },
    },
  };
  let registered = false;
  return {
    registerMobileWallet: () => {
      if (!registered) getWallets().register(stand);
      registered = true;
    },
  };
});

const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 15; Seeker) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";
const ACCOUNT: WalletAccount = {
  address: ADDRESS,
  publicKey: new Uint8Array(32),
  chains: ["solana:devnet"],
  features: [],
};

let host: HTMLElement;
let root: Root;
let seen: ReturnType<typeof useWallet>;

function Grab() {
  seen = useWallet();
  return null;
}

const sheetOpen = () => Boolean(host.querySelector("dialog[open]"));

/** Opens Connect wallet and taps the phone's wallet; resolves once the stand-in has been asked to connect. */
async function tapPhoneWallet() {
  await act(async () =>
    root.render(
      <WalletProvider>
        <Grab />
        <ConnectDialog />
      </WalletProvider>,
    ),
  );
  await act(async () => seen.openConnect());
  const row = await vi.waitFor(() => {
    const found = host.querySelector<HTMLButtonElement>("dialog[open] .wallet-row");
    if (!found) throw new Error("no row yet");
    return found;
  });
  await act(async () => row.click());
  await vi.waitFor(() => expect(phone.settle).toBeDefined());
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "userAgent", { value: ANDROID_CHROME, configurable: true });
  phone.settle = undefined;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("tapping the phone's wallet in Connect wallet", () => {
  it("puts the sheet away while the phone's wallet takes over, and connects", async () => {
    await tapPhoneWallet();
    expect(sheetOpen()).toBe(false);
    await act(async () => phone.settle?.resolve([ACCOUNT]));
    await vi.waitFor(() => expect(seen.wallet?.address).toBe(ADDRESS));
    expect(sheetOpen()).toBe(false);
  });

  it("brings the sheet back with the reason when the phone's wallet refuses", async () => {
    await tapPhoneWallet();
    expect(sheetOpen()).toBe(false);
    const refused = Object.assign(new Error("authorization request failed"), {
      name: "SolanaMobileWalletAdapterProtocolError",
      code: -1,
    });
    await act(async () => phone.settle?.reject(new Error(refused.message, { cause: refused })));
    await vi.waitFor(() => expect(sheetOpen()).toBe(true));
    expect(host.querySelector("dialog[open] [role=alert]")?.textContent).toBe(DECLINED);
    expect(seen.wallet).toBeUndefined();
  });

  it("waits for the phone wallet's own prompt to close before coming back", async () => {
    await tapPhoneWallet();
    // the adapter's "no wallet found" prompt stays up after its connect has already failed
    const prompt = document.createElement("mobile-wallet-adapter-error-modal");
    document.body.appendChild(prompt);
    const notFound = Object.assign(new Error("Found no installed wallet"), {
      name: "SolanaMobileWalletAdapterError",
      code: "ERROR_WALLET_NOT_FOUND",
    });
    await act(async () => phone.settle?.reject(new Error(notFound.message, { cause: notFound })));
    await new Promise((r) => setTimeout(r, 50));
    expect(sheetOpen()).toBe(false);
    await act(async () => prompt.remove());
    await vi.waitFor(() => expect(sheetOpen()).toBe(true));
    expect(host.querySelector("dialog[open] [role=alert]")?.textContent).toBe(NO_PHONE_WALLET);
  });
});
