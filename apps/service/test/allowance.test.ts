import { type Address, address, getAddressEncoder } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import { readTokenAllowance } from "../src/allowance";
import { type AttestRequest, attestDraw } from "../src/attestor";
import treasuries from "./fixtures/treasury-accounts.json";
import {
  CARD,
  fakeCc,
  fakeChain,
  NOW,
  POLICY,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  world,
} from "./support";

/** The devnet lane treasury named by the real Quote in the fixtures. */
const TREASURY = address(REAL_QUOTE.treasury);

/** A token account's bytes with the delegate and delegated amount set; the rest as the real ones. */
function tokenAccount(input: { delegate: Address | null; delegatedAmount: bigint }): Uint8Array {
  const data = new Uint8Array(Buffer.from(treasuries.devnet.data, "base64"));
  const view = new DataView(data.buffer);
  view.setUint32(72, input.delegate ? 1 : 0, true);
  data.fill(0, 76, 108);
  if (input.delegate) data.set(getAddressEncoder().encode(input.delegate), 76);
  view.setBigUint64(121, input.delegatedAmount, true);
  return data;
}

async function setup(
  treasury: { data?: Uint8Array; owner?: Address } | null,
  options: { check?: boolean } = {},
) {
  const w = await world();
  if (treasury) {
    w.state.accounts.set(TREASURY, {
      address: TREASURY,
      owner: treasury.owner ?? TOKEN_PROGRAM_ADDRESS,
      data: treasury.data ?? tokenAccount({ delegate: POLICY, delegatedAmount: REAL_PRICE }),
    });
  }
  let signs = 0;
  const attestor = {
    ...w.attestor,
    signTransactions: async (...args: Parameters<typeof w.attestor.signTransactions>) => {
      signs++;
      return w.attestor.signTransactions(...args);
    },
  };
  const deps = {
    attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    allowedPlayers: "everyone" as const,
    emails: "off" as const,
    pnft: "off" as const,
    legacy: "off" as const,
    allowance: options.check === false ? ("off" as const) : { treasury: TREASURY },
  };
  const request: AttestRequest = {
    card: CARD,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote: REAL_QUOTE,
  };
  return { w, deps, request, signs: () => signs };
}

const reason = (outcome: Awaited<ReturnType<typeof attestDraw>>) => (outcome.ok ? "ok" : outcome.reason);

describe("reading a token account's allowance", () => {
  it("reads the delegate and the delegated amount of the real treasury accounts", () => {
    const mainnet = readTokenAllowance(new Uint8Array(Buffer.from(treasuries.mainnet.data, "base64")));
    expect(mainnet).toEqual({ delegate: POLICY, delegatedAmount: 34_110_000n });
    const devnet = readTokenAllowance(new Uint8Array(Buffer.from(treasuries.devnet.data, "base64")));
    expect(devnet?.delegate).toBe(POLICY);
    expect(devnet?.delegatedAmount).toBeGreaterThan(2n ** 63n);
  });

  it("reads no delegate as null, and refuses data that is not a token account", () => {
    expect(readTokenAllowance(tokenAccount({ delegate: null, delegatedAmount: 0n }))).toEqual({
      delegate: null,
      delegatedAmount: 0n,
    });
    expect(readTokenAllowance(new Uint8Array(100))).toBeNull();
    expect(readTokenAllowance(new Uint8Array(0))).toBeNull();
  });
});

describe("the Attestor and the buyback allowance", () => {
  it("co-signs when the allowance equals the Quote's price or is above it", async () => {
    for (const allowance of [REAL_PRICE, REAL_PRICE + 1n, 2n ** 64n - 1n]) {
      const t = await setup({ data: tokenAccount({ delegate: POLICY, delegatedAmount: allowance }) });
      expect(reason(await attestDraw(t.request, t.deps))).toBe("ok");
      expect(t.signs()).toBe(1);
    }
  });

  it("refuses with `buyback-allowance-too-low` when the price is above the allowance, and signs nothing", async () => {
    const t = await setup({ data: tokenAccount({ delegate: POLICY, delegatedAmount: REAL_PRICE - 1n }) });
    const outcome = await attestDraw(t.request, t.deps);
    expect(outcome).toMatchObject({ ok: false, kind: "refused", reason: "buyback-allowance-too-low" });
    expect(t.signs()).toBe(0);
    expect(t.w.state.blockhashCalls).toBe(0);
    const empty = await setup({ data: tokenAccount({ delegate: POLICY, delegatedAmount: 0n }) });
    expect(reason(await attestDraw(empty.request, empty.deps))).toBe("buyback-allowance-too-low");
  });

  it("refuses with `buyback-allowance-unavailable` when there is no delegate or another one", async () => {
    const none = await setup({ data: tokenAccount({ delegate: null, delegatedAmount: 2n ** 64n - 1n }) });
    expect(reason(await attestDraw(none.request, none.deps))).toBe("buyback-allowance-unavailable");
    const other = await setup({
      data: tokenAccount({
        delegate: address("11111111111111111111111111111111"),
        delegatedAmount: 2n ** 64n - 1n,
      }),
    });
    expect(reason(await attestDraw(other.request, other.deps))).toBe("buyback-allowance-unavailable");
    expect(none.signs() + other.signs()).toBe(0);
  });

  it("fails closed when the treasury account is missing, not a token account, or cannot be read", async () => {
    const missing = await setup(null);
    expect(reason(await attestDraw(missing.request, missing.deps))).toBe("buyback-allowance-unavailable");
    const short = await setup({ data: new Uint8Array(50) });
    expect(reason(await attestDraw(short.request, short.deps))).toBe("buyback-allowance-unavailable");
    const foreign = await setup({ owner: address("11111111111111111111111111111111") });
    expect(reason(await attestDraw(foreign.request, foreign.deps))).toBe("buyback-allowance-unavailable");

    const failing = await setup({});
    const failingChain = fakeChain(failing.w.state);
    const broken = {
      ...failing.deps,
      chain: {
        ...failingChain,
        getAccount: async (a: Address) => {
          if (a === TREASURY) throw new Error("rpc down");
          return failingChain.getAccount(a);
        },
      },
    };
    const outcome = await attestDraw(failing.request, broken);
    expect(outcome).toMatchObject({ ok: false, kind: "refused", reason: "buyback-allowance-unavailable" });
    expect(failing.signs()).toBe(0);
  });

  it("refuses a Quote that names another treasury than the one that was checked, even when that one is fine", async () => {
    const t = await setup({});
    const elsewhere = address("D9CEogjHA6CpS12F8St9zpSco7pQKJB5uR1RqDsuzQZk");
    t.w.state.accounts.set(elsewhere, {
      address: elsewhere,
      owner: TOKEN_PROGRAM_ADDRESS,
      data: tokenAccount({ delegate: POLICY, delegatedAmount: 2n ** 64n - 1n }),
    });
    const deps = { ...t.deps, allowance: { treasury: elsewhere } };
    expect(reason(await attestDraw(t.request, deps))).toBe("buyback-allowance-unavailable");
    expect(t.signs()).toBe(0);
  });

  it("does not read the treasury, and signs, when the check is switched off", async () => {
    const t = await setup({ data: tokenAccount({ delegate: null, delegatedAmount: 0n }) }, { check: false });
    expect(reason(await attestDraw(t.request, t.deps))).toBe("ok");
  });

  it("reports an allowance problem in its own words, apart from the other refusals", async () => {
    const t = await setup({ data: tokenAccount({ delegate: POLICY, delegatedAmount: 1n }) });
    const outcome = await attestDraw(t.request, t.deps);
    if (outcome.ok) throw new Error("signed");
    expect(outcome.message).toMatch(/Collector Crypt/);
  });
});
