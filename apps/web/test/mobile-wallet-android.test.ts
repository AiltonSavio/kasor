// @vitest-environment happy-dom
// On an Android phone's browser no wallet is injected: the phone's own wallets (the Seeker's included) are reached through
// Mobile Wallet Adapter, which Kasor registers as one more wallet-standard wallet. A registered wallet stays registered for
// the page's life, so the Android case has this file to itself (`mobile-wallet-elsewhere.test.ts` has the others).
import { SolanaMobileWalletAdapterWalletName } from "@solana-mobile/wallet-standard-mobile";
import { beforeAll, describe, expect, it } from "vitest";
import { CHAIN } from "../src/lib/config";
import { registerMobileWallet } from "../src/lib/wallet/mobile";
import { MOBILE_WALLET_NAME } from "../src/lib/wallet/phone";
import { listStandardWallets } from "../src/lib/wallet/standard";

const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 15; Seeker) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";

beforeAll(() => {
  Object.defineProperty(window, "isSecureContext", { value: true, configurable: true });
  Object.defineProperty(navigator, "userAgent", { value: ANDROID_CHROME, configurable: true });
});

describe("Mobile Wallet Adapter in an Android browser", () => {
  it("is offered as a wallet that connects and signs on this build's network", () => {
    registerMobileWallet();
    const mobile = listStandardWallets().filter((w) => w.name === "Mobile Wallet Adapter");
    expect(mobile).toHaveLength(1);
    expect(mobile[0]?.chains).toEqual([CHAIN]);
  });

  it("registers under the name the connect sheet steps aside for", () => {
    expect(SolanaMobileWalletAdapterWalletName).toBe(MOBILE_WALLET_NAME);
  });

  it("is offered once however often the page registers it", () => {
    registerMobileWallet();
    registerMobileWallet();
    expect(listStandardWallets().filter((w) => w.name === "Mobile Wallet Adapter")).toHaveLength(1);
  });
});
