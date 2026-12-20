// @vitest-environment happy-dom

import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MOBILE_WALLET_NAME } from "@/lib/wallet/names";
import { connectStandardWallet } from "@/lib/wallet/standard";
import { APPROVAL_WAIT, ApprovalUnanswered, answering, awaitApproval } from "@/lib/wallet/wait";
import { within } from "@/lib/within";

/** The tab as a phone browser reports it: hidden while the wallet app is in front. */
function tab() {
  let hidden = false;
  const listeners = new Set<() => void>();
  return {
    port: {
      hidden: () => hidden,
      watch(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    watching: () => listeners.size,
    leave() {
      hidden = true;
      for (const listener of listeners) listener();
    },
    comeBack() {
      hidden = false;
      for (const listener of listeners) listener();
    },
  };
}
const SIGNED = Uint8Array.of(9);
const settled = async <T>(asked: Promise<T>) => {
  const seen = vi.fn();
  asked.then(
    () => seen("answered"),
    (error) => seen(error),
  );
  await vi.advanceTimersByTimeAsync(0);
  return seen;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("hands back what the wallet signed and stops watching the tab", async () => {
  const t = tab();
  const wallet = Promise.withResolvers<Uint8Array>();
  const asked = awaitApproval(() => wallet.promise, { awayApp: true, tab: t.port });
  t.leave();
  await vi.advanceTimersByTimeAsync(60_000);
  t.comeBack();
  wallet.resolve(SIGNED);
  expect(await asked).toBe(SIGNED);
  expect(t.watching()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("gives up soon after Ana is back from her wallet app with no answer, and drops a signature that comes late", async () => {
  const t = tab();
  const wallet = Promise.withResolvers<Uint8Array>();
  const asked = awaitApproval(() => wallet.promise, { awayApp: true, tab: t.port });
  const seen = await settled(asked);
  t.leave();
  await vi.advanceTimersByTimeAsync(45_000);
  t.comeBack();
  await vi.advanceTimersByTimeAsync(APPROVAL_WAIT.afterReturnMs - 1);
  expect(seen).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(seen).toHaveBeenCalledExactlyOnceWith(expect.any(ApprovalUnanswered));
  wallet.resolve(SIGNED);
  await vi.advanceTimersByTimeAsync(0);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(t.watching()).toBe(0);
});

it("keeps waiting when she goes back to the wallet app to approve", async () => {
  const t = tab();
  const wallet = Promise.withResolvers<Uint8Array>();
  const asked = awaitApproval(() => wallet.promise, { awayApp: true, tab: t.port });
  t.leave();
  t.comeBack();
  await vi.advanceTimersByTimeAsync(APPROVAL_WAIT.afterReturnMs - 1000);
  t.leave();
  await vi.advanceTimersByTimeAsync(30_000);
  wallet.resolve(SIGNED);
  expect(await asked).toBe(SIGNED);
});

it("does not give up on a wallet that answers on this screen because she looked at another tab", async () => {
  const t = tab();
  const wallet = Promise.withResolvers<Uint8Array>();
  const seen = await settled(awaitApproval(() => wallet.promise, { awayApp: false, tab: t.port }));
  t.leave();
  t.comeBack();
  await vi.advanceTimersByTimeAsync(APPROVAL_WAIT.afterReturnMs * 3);
  expect(seen).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(APPROVAL_WAIT.wholeMs);
  expect(seen).toHaveBeenCalledExactlyOnceWith(expect.any(ApprovalUnanswered));
});

it("passes a decline straight through", async () => {
  const declined = Object.assign(new Error("User rejected the request."), { code: 4001 });
  const asked = awaitApproval(() => Promise.reject(declined), { awayApp: true, tab: tab().port });
  await expect(asked).rejects.toBe(declined);
  expect(vi.getTimerCount()).toBe(0);
});

it("bounds every transaction approval of a wallet, as the phone's wallet app or on this screen", async () => {
  const never = (_: Uint8Array) => new Promise<Uint8Array>(() => {});
  for (const name of [MOBILE_WALLET_NAME, "Phantom"]) {
    const wallet = answering({ name, address: "Ana" as never, signTransaction: never });
    const seen = await settled(wallet.signTransaction(Uint8Array.of(1)));
    await vi.advanceTimersByTimeAsync(APPROVAL_WAIT.wholeMs);
    expect(seen).toHaveBeenCalledExactlyOnceWith(expect.any(ApprovalUnanswered));
  }
});

it("stops waiting for work that takes too long, with the words it was given", async () => {
  const seen = await settled(within(30_000, new Promise(() => {}), "Too slow."));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(seen.mock.calls[0]?.[0]).toMatchObject({ message: "Too slow." });
  await expect(within(30_000, Promise.resolve("done"), "Too slow.")).resolves.toBe("done");
  expect(vi.getTimerCount()).toBe(0);
});

it("drops the answer of a wallet whose account was disconnected while it was asked", async () => {
  let current = true;
  const signed = new Uint8Array([7]);
  const wallet = answering({
    name: "Ana's wallet",
    address: "Ana",
    isCurrent: () => current,
    signTransaction: async () => {
      current = false;
      return signed;
    },
  } as never as import("@/lib/wallet/types").AppWallet);
  await expect(wallet.signTransaction(new Uint8Array(1))).rejects.toThrow("Reconnect the original wallet");
});

it("stops waiting immediately when its abort signal fires, and drops a late signature", async () => {
  const t = tab();
  const wallet = Promise.withResolvers<Uint8Array>();
  const controller = new AbortController();
  const asked = awaitApproval(() => wallet.promise, {
    awayApp: false,
    tab: t.port,
    signal: controller.signal,
  });
  const seen = await settled(asked);
  expect(seen).not.toHaveBeenCalled();
  controller.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(seen.mock.calls[0]?.[0]).toMatchObject({ message: "Reconnect the original wallet to continue." });
  wallet.resolve(SIGNED);
  await vi.advanceTimersByTimeAsync(0);
  expect(seen).toHaveBeenCalledTimes(1);
  expect(t.watching()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("aborts a pending approval immediately when the wallet-standard change event switches accounts", async () => {
  const account: WalletAccount = {
    address: "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP",
    publicKey: new Uint8Array(32),
    chains: ["solana:devnet"],
    features: [],
  };
  let accounts = [account];
  const listeners = new Set<() => void>();
  const pending = Promise.withResolvers<Uint8Array>();
  const adapter = {
    version: "1.0.0",
    name: "Jupiter",
    icon: "data:image/svg+xml;base64,AAA",
    chains: ["solana:devnet"],
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => ({ accounts }),
      },
      "standard:events": {
        version: "1.0.0",
        on: (event: string, listener: () => void) => {
          if (event === "change") listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: [0],
        signTransaction: async () => [{ signedTransaction: await pending.promise }],
      },
    },
  } as unknown as Wallet;
  const wallet = answering(await connectStandardWallet(adapter));
  const asked = wallet.signTransaction(new Uint8Array([1]));
  expect(listeners.size).toBe(1);
  // Switch account inside the wallet extension without disconnecting in the page UI.
  accounts = [{ ...account, address: "other" }];
  for (const listener of listeners) listener();
  await expect(asked).rejects.toThrow("Reconnect the original wallet");
  expect(listeners.size).toBe(0);
  pending.resolve(SIGNED);
  await vi.advanceTimersByTimeAsync(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("does not abort when wallet-standard accounts briefly go empty and return to the same account", async () => {
  const account: WalletAccount = {
    address: "CsAcFh1vW5yQxVv9bW6mY1bP6C3mQ1Ea2R7x8Z52QZP",
    publicKey: new Uint8Array(32),
    chains: ["solana:devnet"],
    features: [],
  };
  let accounts: WalletAccount[] = [account];
  const listeners = new Set<() => void>();
  const pending = Promise.withResolvers<Uint8Array>();
  const adapter = {
    version: "1.0.0",
    name: "Jupiter",
    icon: "data:image/svg+xml;base64,AAA",
    chains: ["solana:devnet"],
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => ({ accounts }),
      },
      "standard:events": {
        version: "1.0.0",
        on: (event: string, listener: () => void) => {
          if (event === "change") listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: [0],
        signTransaction: async () => [{ signedTransaction: await pending.promise }],
      },
    },
  } as unknown as Wallet;
  const wallet = answering(await connectStandardWallet(adapter));
  const asked = wallet.signTransaction(new Uint8Array([1]));
  // Accounts briefly clear during a wallet refresh, then return to the same account.
  accounts = [];
  for (const listener of listeners) listener();
  accounts = [account];
  for (const listener of listeners) listener();
  pending.resolve(SIGNED);
  expect(await asked).toBe(SIGNED);
  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
