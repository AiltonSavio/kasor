// @vitest-environment happy-dom

import { address } from "@solana/kit";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { NotSent } from "@/lib/chain";
import { inputPayment, walletSwap } from "@/lib/checkout/inputPayment";
import { paymentPorts } from "@/lib/checkoutRun/paymentPorts";
import { BEN_REPORT } from "./fixtures/token-pay";

// Two tabs of one browser, each on its own checkout, both offered Ben a swap before either was sent.
const broadcast = vi.fn();
vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  sendAndConfirm: (signed: Uint8Array) => broadcast(signed),
}));
const ben = {
  name: "Ben",
  address: address(BEN_REPORT.wallet),
  signTransaction: async (transaction: Uint8Array) => transaction,
};
/** A signed swap whose signature is `mark` repeated. */
const swapSigned = (mark: number) => Uint8Array.of(1, ...new Array(64).fill(mark), 0);
const chain = { status: async () => undefined, blockHeight: async () => 41n };
const tab = () => paymentPorts(new QueryClient(), ben);

afterEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

it("refuses to record a second swap for a wallet while another is recorded, and keeps the first's record", async () => {
  const storage = new Map<string, string>();
  const port = {
    setItem: (key: string, value: string) => void storage.set(key, value),
    getItem: (key: string) => storage.get(key) ?? null,
    removeItem: (key: string) => void storage.delete(key),
  };
  const first = { signature: "5".repeat(88), lastValidBlockHeight: 42n };
  const second = { signature: "6".repeat(88), lastValidBlockHeight: 42n };
  walletSwap("Ben", port).start(first);
  expect(() => walletSwap("Ben", port).start(second)).toThrow("previous swap");
  walletSwap("Ben", port).finish(second.signature);
  expect(await walletSwap("Ben", port).pending(chain)).toBe(true);
  walletSwap("Ben", port).finish(first.signature);
  walletSwap("Ben", port).start(second);
  expect(await walletSwap("Ben", port).pending(chain)).toBe(true);
});

it("broadcasts one swap per wallet at a time: the other tab's is refused as not sent and leaves the first's record", async () => {
  const landing = Promise.withResolvers<string>();
  broadcast.mockImplementationOnce(() => landing.promise);
  const sending = tab().send("one", swapSigned(1), 42n);
  await expect(tab().send("two", swapSigned(2), 42n)).rejects.toThrow(NotSent);
  // A second swap on the first tab's own checkout is refused the same way.
  await expect(tab().send("one", swapSigned(3), 42n)).rejects.toThrow(NotSent);
  expect(broadcast).toHaveBeenCalledTimes(1);
  expect(await walletSwap(ben.address).pending(chain)).toBe(true);
  expect(await inputPayment("two").read(chain)).toBe("unpaid");
  expect(await inputPayment("one").read(chain)).toBe("pending");
  landing.resolve("landed");
  await sending;
  expect(await walletSwap(ben.address).pending(chain)).toBe(false);
  expect(await inputPayment("one").read(chain)).toBe("swapped");
});
