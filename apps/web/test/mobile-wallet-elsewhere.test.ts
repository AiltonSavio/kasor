// @vitest-environment happy-dom
// Away from an Android browser Mobile Wallet Adapter is not offered: a desktop browser lists its extensions as before, and a
// wallet's in-app browser (Phantom's, Solflare's) keeps the wallet it injects as the only one, which still connects and
// signs. Neither case registers the adapter, so both share this file; the Android case is in `mobile-wallet-android.test.ts`.
import type { SolanaSignTransactionFeature } from "@solana/wallet-standard-features";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { StandardConnectFeature } from "@wallet-standard/features";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DESKTOP_CHROME =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
// Phantom's and Solflare's in-app browsers are Android WebViews: "; wv)" in the user agent.
const ANDROID_IN_APP =
  "Mozilla/5.0 (Linux; Android 15; Seeker; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36";

const ADDRESS = "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP";
const SIGNED = new Uint8Array([9, 9, 9]);

// The wallet registry is a package's, which `vi.resetModules` keeps: each test takes its own wallet away again.
let removeInjected = () => {};

/** A wallet the way Phantom injects itself: connects with one devnet account and signs by returning `SIGNED`. */
function injectedWallet(): Wallet {
  const account: WalletAccount = {
    address: ADDRESS,
    publicKey: new Uint8Array(32),
    chains: ["solana:devnet"],
    features: [],
  };
  const connect: StandardConnectFeature = {
    "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account] }) },
  };
  const sign: SolanaSignTransactionFeature = {
    "solana:signTransaction": {
      version: "1.0.0",
      supportedTransactionVersions: [0],
      signTransaction: async (...inputs) => inputs.map(() => ({ signedTransaction: SIGNED })),
    },
  };
  return {
    version: "1.0.0",
    name: "Phantom",
    icon: "data:image/svg+xml;base64,AAA",
    chains: ["solana:devnet", "solana:mainnet"],
    accounts: [],
    features: { ...connect, ...sign },
  };
}

/**
 * Opens a fresh page in a browser with this user agent where Phantom has injected itself, registers the adapter as the
 * connect sheet does, and returns the wallets the page offers.
 */
async function openPage(userAgent: string) {
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
  const { getWallets } = await import("@wallet-standard/app");
  removeInjected = getWallets().register(injectedWallet());
  const { registerMobileWallet } = await import("../src/lib/wallet/mobile");
  const standard = await import("../src/lib/wallet/standard");
  registerMobileWallet();
  return { wallets: standard.listStandardWallets(), connect: standard.connectStandardWallet };
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  removeInjected();
});

describe.each([
  ["a desktop browser", DESKTOP_CHROME],
  ["a wallet's in-app browser", ANDROID_IN_APP],
])("in %s", (_, userAgent) => {
  it("the injected wallet is the only one offered", async () => {
    const { wallets } = await openPage(userAgent);
    expect(wallets.map((w) => w.name)).toEqual(["Phantom"]);
  });

  it("the injected wallet still connects and signs", async () => {
    const { wallets, connect } = await openPage(userAgent);
    const [phantom] = wallets;
    if (!phantom) throw new Error("no wallet offered");
    const wallet = await connect(phantom);
    expect(wallet.address).toBe(ADDRESS);
    expect(await wallet.signTransaction(new Uint8Array([1, 2, 3]))).toEqual(SIGNED);
  });
});
