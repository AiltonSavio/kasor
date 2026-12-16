import { type Address, getAddressEncoder } from "@solana/kit";
import { describe, expect, it } from "vitest";
import { saleAllowance } from "@/server/saleAllowance";

const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const POLICY = "6UjEiB4XzrFmxxfzchy95Vygaeo11uvstBYJTqDTbHjq" as Address;
const ACCOUNT = "D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk";
const USDC = 1_000_000n;

/** Collector Crypt's buyback account as an SPL token account: `delegate` may spend `delegatedAmount` of it. */
function buybackAccount(delegatedAmount: bigint, delegate: Address | null = POLICY) {
  const data = new Uint8Array(165);
  const view = new DataView(data.buffer);
  view.setUint32(72, delegate ? 1 : 0, true);
  if (delegate) data.set(getAddressEncoder().encode(delegate), 76);
  view.setBigUint64(121, delegatedAmount, true);
  return { owner: TOKEN_PROGRAM, data };
}

function world(first: ReturnType<typeof buybackAccount> | null | Error) {
  const w = {
    time: 1_800_000_000_000,
    account: first as ReturnType<typeof buybackAccount> | null | Error,
    reads: 0,
    alerts: [] as { event: string; detail: Record<string, unknown> }[],
  };
  const allowance = saleAllowance({
    network: "mainnet",
    account: ACCOUNT,
    policy: POLICY,
    alertBelow: 2_000n * USDC,
    now: () => w.time,
    read: async () => {
      w.reads++;
      if (w.account instanceof Error) throw w.account;
      return w.account;
    },
    alert: (event, detail) => w.alerts.push({ event, detail }),
  });
  return { w, allowance };
}

describe("what the buyback can still pay", () => {
  it("is the buyback account's allowance to Collector Crypt's policy", async () => {
    const { allowance } = world(buybackAccount(49_861n * USDC));
    expect(await allowance.current()).toBe(49_861n * USDC);
  });

  it("is nothing when the buyback account has no delegate, another delegate, or is not a token account", async () => {
    const other = "11111111111111111111111111111111" as Address;
    for (const account of [
      buybackAccount(49_861n * USDC, null),
      buybackAccount(49_861n * USDC, other),
      { owner: other, data: buybackAccount(49_861n * USDC).data },
      null,
    ]) {
      const { allowance } = world(account);
      expect(await allowance.current()).toBe(0n);
    }
  });

  it("is read again only after half a minute", async () => {
    const { w, allowance } = world(buybackAccount(49_861n * USDC));
    await allowance.current();
    w.account = buybackAccount(34n * USDC);
    w.time += 29_000;
    expect(await allowance.current()).toBe(49_861n * USDC);
    w.time += 2_000;
    expect(await allowance.current()).toBe(34n * USDC);
    expect(w.reads).toBe(2);
  });

  it("keeps the last reading for ten minutes when the chain cannot be read, then is unknown", async () => {
    const { w, allowance } = world(buybackAccount(49_861n * USDC));
    await allowance.current();
    w.account = new Error("rpc down");
    w.time += 9 * 60_000;
    expect(await allowance.current()).toBe(49_861n * USDC);
    w.time += 2 * 60_000;
    expect(await allowance.current()).toBeUndefined();
  });
});

describe("the alert when the allowance falls under its alert level", () => {
  it("names the allowance and the alert level, once a day", async () => {
    const { w, allowance } = world(buybackAccount(1_500n * USDC));
    await allowance.current();
    expect(w.alerts).toEqual([
      {
        event: "buyback-allowance-low",
        detail: {
          network: "mainnet",
          account: ACCOUNT,
          allowance: "1,500.00 USDC",
          alertBelow: "2,000.00 USDC",
        },
      },
    ]);
    for (const step of [60_000, 60 * 60_000, 20 * 60 * 60_000]) {
      w.time += step;
      await allowance.current();
    }
    expect(w.alerts).toHaveLength(1);
    w.time += 3 * 60 * 60_000;
    w.account = buybackAccount(34n * USDC);
    await allowance.current();
    expect(w.alerts).toHaveLength(2);
    expect(w.alerts[1]?.detail).toMatchObject({ allowance: "34.00 USDC" });
  });

  it("says nothing at or above the alert level, nor when the chain cannot be read", async () => {
    const { w, allowance } = world(buybackAccount(2_000n * USDC));
    await allowance.current();
    w.account = new Error("rpc down");
    w.time += 11 * 60_000;
    await allowance.current();
    expect(w.alerts).toEqual([]);
  });
});

describe("whether a sale is paused", () => {
  it("pauses a price above the allowance, not one equal to it, and none while the allowance is unknown", async () => {
    const { allowance } = world(buybackAccount(40n * USDC));
    expect(await allowance.pauses(40n * USDC + 1n)).toBe(true);
    expect(await allowance.pauses(40n * USDC)).toBe(false);
    const unread = world(new Error("rpc down")).allowance;
    expect(await unread.pauses(40n * USDC + 1n)).toBe(false);
  });
});
