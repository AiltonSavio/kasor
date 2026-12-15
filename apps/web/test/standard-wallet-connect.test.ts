// A wallet can change what it offers once connected: Mobile Wallet Adapter only learns from the phone's wallet at connect
// whether it signs without sending. Kasor's server sends what the Player signs, so a wallet that lost signing at connect is
// refused there, in a sentence, not later in the middle of a purchase.
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { describe, expect, it } from "vitest";
import { connectStandardWallet, reconnectStandardWallet } from "../src/lib/wallet/standard";

const ACCOUNT: WalletAccount = {
  address: "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP",
  publicKey: new Uint8Array(32),
  chains: ["solana:devnet"],
  features: [],
};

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

describe("a wallet connected before a reload", () => {
  const limits = { registerMs: 40, connectMs: 40 };
  const signing = {
    "solana:signTransaction": {
      version: "1.0.0",
      supportedTransactionVersions: [0],
      signTransaction: async () => [{ signedTransaction: new Uint8Array([7]) }],
    },
  };
  let serial = 0;
  function browserWallet(connect: (input?: { silent?: boolean }) => Promise<{ accounts: WalletAccount[] }>) {
    const asked: (boolean | undefined)[] = [];
    const wallet = {
      version: "1.0.0",
      name: `Reload wallet ${++serial}`,
      icon: "data:image/svg+xml;base64,AAA",
      chains: ["solana:devnet"],
      accounts: [],
      features: {
        "standard:connect": {
          version: "1.0.0",
          connect: (input?: { silent?: boolean }) => {
            asked.push(input?.silent);
            return connect(input);
          },
        },
        ...signing,
      },
    } as unknown as Wallet;
    return { wallet, asked };
  }

  it("comes back by a silent connect, never a prompting one", async () => {
    const { wallet, asked } = browserWallet(async () => ({ accounts: [ACCOUNT] }));
    getWallets().register(wallet);
    const back = await reconnectStandardWallet(wallet.name, limits);
    expect(back).toMatchObject({ address: ACCOUNT.address, name: wallet.name });
    expect(asked).toEqual([true]);
  });

  it("comes back when its extension registers after the page has loaded", async () => {
    const { wallet } = browserWallet(async () => ({ accounts: [ACCOUNT] }));
    const waiting = reconnectStandardWallet(wallet.name, limits);
    setTimeout(() => getWallets().register(wallet), 5);
    expect(await waiting).toMatchObject({ address: ACCOUNT.address });
  });

  it.each([
    ["never registers", undefined],
    ["no longer trusts the site", async () => ({ accounts: [] })],
    [
      "refuses",
      async () => {
        throw new Error("not trusted");
      },
    ],
  ] as const)("does not come back when the wallet %s", async (_, connect) => {
    const { wallet } = browserWallet(connect ?? (async () => ({ accounts: [ACCOUNT] })));
    if (connect) getWallets().register(wallet);
    expect(await reconnectStandardWallet(wallet.name, limits)).toBeUndefined();
  });

  it("says so when the wallet does not answer in time, which is not a refusal", async () => {
    const { wallet } = browserWallet(() => new Promise<{ accounts: WalletAccount[] }>(() => undefined));
    getWallets().register(wallet);
    expect(await reconnectStandardWallet(wallet.name, limits)).toBe("unanswered");
  });
});

it("can pause a checkout if the connected account or its chain changes", async () => {
  const adapter = phoneWallet(true);
  const wallet = await connectStandardWallet(adapter);
  expect(wallet.isCurrent?.()).toBe(true);
  let accounts = [{ ...ACCOUNT, chains: ["solana:mainnet"] }];
  Object.defineProperty(adapter, "accounts", { get: () => accounts });
  expect(wallet.isCurrent?.()).toBe(false);
  accounts = [{ ...ACCOUNT, address: "other", chains: ["solana:devnet"] }];
  expect(wallet.isCurrent?.()).toBe(false);
});
