// A wallet can change what it offers once connected: Mobile Wallet Adapter only learns from the phone's wallet at connect
// whether it signs without sending. Kasor's server sends what the Player signs, so a wallet that lost signing at connect is
// refused there, in a sentence, not later in the middle of a purchase.
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { describe, expect, it } from "vitest";
import { connectStandardWallet } from "../src/lib/wallet/standard";

const ACCOUNT: WalletAccount = {
  address: "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP",
  publicKey: new Uint8Array(32),
  chains: ["solana:devnet"],
  features: [],
};

/** A wallet that offers signing until it connects, and keeps it only when `signsAfterConnect`. */
function phoneWallet(signsAfterConnect: boolean): Wallet {
  let connected = false;
  const sign = {
    "solana:signTransaction": {
      version: "1.0.0",
      supportedTransactionVersions: [0],
      signTransaction: async () => [{ signedTransaction: new Uint8Array([7]) }],
    },
  };
  return {
    version: "1.0.0",
    name: "Mobile Wallet Adapter",
    icon: "data:image/svg+xml;base64,AAA",
    chains: ["solana:devnet"],
    get accounts() {
      return connected ? [ACCOUNT] : [];
    },
    get features() {
      return {
        "standard:connect": {
          version: "1.0.0",
          connect: async () => {
            connected = true;
            return { accounts: [ACCOUNT] };
          },
        },
        ...(!connected || signsAfterConnect ? sign : {}),
      };
    },
  } as Wallet;
}

describe("connecting a wallet that may change its features", () => {
  it("connects and signs when it still signs after connecting", async () => {
    const wallet = await connectStandardWallet(phoneWallet(true));
    expect(await wallet.signTransaction(new Uint8Array([1]))).toEqual(new Uint8Array([7]));
  });

  it("is refused at connect when it no longer signs without sending", async () => {
    await expect(connectStandardWallet(phoneWallet(false))).rejects.toThrow(
      "Mobile Wallet Adapter cannot sign Solana transactions",
    );
  });
});

describe("disconnecting a connected wallet", () => {
  const signing = {
    "solana:signTransaction": {
      version: "1.0.0",
      supportedTransactionVersions: [0],
      signTransaction: async () => [{ signedTransaction: new Uint8Array([7]) }],
    },
  };
  const base = {
    version: "1.0.0",
    icon: "data:image/svg+xml;base64,AAA",
    chains: ["solana:devnet"],
    accounts: [],
  };
  const connect = {
    "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [ACCOUNT] }) },
  };

  it("tells the wallet, so it forgets the approval it kept", async () => {
    let told = 0;
    const disconnect = { "standard:disconnect": { version: "1.0.0", disconnect: async () => void told++ } };
    const wallet = await connectStandardWallet({
      ...base,
      name: "Mobile Wallet Adapter",
      features: { ...connect, ...signing, ...disconnect },
    } as Wallet);
    await wallet.disconnect?.();
    expect(told).toBe(1);
  });

  it("has nothing to tell a wallet that offers no disconnect", async () => {
    const wallet = await connectStandardWallet({
      ...base,
      name: "Old",
      features: { ...connect, ...signing },
    } as Wallet);
    expect(wallet.disconnect).toBeUndefined();
  });
});
