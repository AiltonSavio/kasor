// @vitest-environment happy-dom
import { address } from "@solana/kit";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import type { WindowSession } from "@/lib/checkout/session";
import { openAppCheckout } from "@/lib/checkoutRun/app";
import { appPorts } from "@/lib/checkoutRun/appPorts";
import { appScreen } from "@/lib/checkoutRun/appScreen";
import { checkoutSessionRead } from "@/lib/data/checkout";

vi.mock("@/lib/chain", async (original) => ({
  ...(await original<typeof import("@/lib/chain")>()),
  confirmSignature: vi.fn(),
}));
afterEach(() => vi.unstubAllGlobals());
const facts = { buyback: 31000000n };
function plain() {
  const data = new QueryClient();
  const key = checkoutSessionRead("one").queryKey;
  const wallet = {
    name: "Ana",
    address: address("11111111111111111111111111111111"),
    signTransaction: vi.fn(async (bytes: Uint8Array) => bytes),
  };
  const s: WindowSession = {
    id: "one",
    wallet: wallet.address,
    state: "revealed",
    card: { name: "Otter", address: "otter", imageUrl: null },
    app: { name: "Ben", id: "ben", theme: { accent: "red", background: "black", text: "white" } },
    packs: [],
    look: { ribbon: "show", reveal: "rip" },
    returnUrl: "https://ben.test",
  };
  data.setQueryData(key, s);
  const ports = appPorts(data, "one", wallet.address, () => wallet, { mode: "popup", nonce: "n" }, vi.fn(), {
    begin: vi.fn(),
  });
  const run = openAppCheckout(ports);
  const leave = run.subscribe(() => {});
  const reports: string[] = [];
  const sends: string[] = [];
  const options = { wrong: false, offline: false, refund: 31000000 };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body ?? "{}"));
    if (url.endsWith("/sell-quote")) return Response.json({ code: "SALE_SWAP_UNFIT" }, { status: 409 });
    if (url.endsWith("/buyback"))
      return Response.json({ serializedTransaction: btoa("a".repeat(65)), refundAmount: options.refund });
    if (url.endsWith("/sold")) {
      reports.push(body.signature);
      if (options.offline) throw Error("offline");
      return Response.json(
        { session: { ...s, salePending: options.wrong ? "wrong" : body.signature } },
        { status: 202 },
      );
    }
    if (url.endsWith("/submitTransaction")) {
      sends.push(body.signedTransaction);
      return Response.json({ signature: reports[0], confirmationStatus: "confirmed" });
    }
    return Response.json({ session: data.getQueryData(key) });
  });
  return {
    run,
    leave,
    options,
    wallet,
    reports,
    sends,
    pending: (salePending: string) => data.setQueryData(key, { ...s, salePending }),
    change: () => data.setQueryData(key, { ...s, id: "other" }),
  };
}
it("shows 28 after a plain sale drops from 31 and waits for a fresh press", async () => {
  const f = plain();
  f.options.refund = 28000000;
  await f.run.sell(facts);
  expect(f.wallet.signTransaction).not.toHaveBeenCalled();
  expect(appScreen(f.run.state(), facts, false)).toMatchObject({
    buyback: 28000000n,
    error: expect.stringMatching(/price/i),
  });
  await f.run.sell(facts);
  expect(f.sends).toHaveLength(1);
});
it.each(["leave", "change"] as const)("discards a late plain signature after %s", async (action) => {
  const f = plain();
  f.wallet.signTransaction.mockImplementation(async (bytes) => {
    f[action]();
    return bytes;
  });
  await f.run.sell(facts);
  expect(f.reports).toEqual([]);
  expect(f.sends).toEqual([]);
});
it("refuses a different pending signature on the same checkout before submitting", async () => {
  const f = plain();
  f.options.wrong = true;
  await f.run.sell(facts);
  expect(f.reports).toHaveLength(1);
  expect(f.sends).toEqual([]);
  expect(f.run.state().session?.salePending).toBeUndefined();
  expect(f.run.state().notice).toMatch(/not submitted/);
});
it("retries an offline registration with the same signed bytes", async () => {
  const f = plain();
  f.options.offline = true;
  await f.run.sell(facts);
  expect(f.reports).toHaveLength(1);
  expect(f.sends).toEqual([]);
  expect(appScreen(f.run.state(), facts, false).kind).toBe("retry");
  f.options.offline = false;
  await f.run.checkAgain();
  expect(f.reports).toEqual([f.reports[0], f.reports[0]]);
  expect(f.sends).toEqual([btoa("a".repeat(65))]);
  expect(f.wallet.signTransaction).toHaveBeenCalledOnce();
});
it("discards a retained signature if the checkout changes before a retry", async () => {
  const f = plain();
  f.options.offline = true;
  await f.run.sell(facts);
  f.change();
  f.options.offline = false;
  await f.run.checkAgain();
  expect(f.reports).toHaveLength(1);
  expect(f.sends).toEqual([]);
});
it.each([true, false])(
  "sends retained bytes once after a focus read, matching pending signature %s",
  async (match) => {
    const f = plain();
    f.options.offline = true;
    await f.run.sell(facts);
    expect(f.sends).toEqual([]);
    const sig = match ? f.reports[0] : "another";
    f.pending(sig);
    f.pending(sig);
    await f.run.checkAgain();
    expect(f.sends).toEqual(match ? [btoa("a".repeat(65))] : []);
    expect(f.reports).toHaveLength(1);
    expect(f.wallet.signTransaction).toHaveBeenCalledOnce();
  },
);
