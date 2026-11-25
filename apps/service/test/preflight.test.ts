import { type Address, address, getAddressEncoder } from "@solana/kit";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { describe, expect, it } from "vitest";
import { type AttestDeps, type AttestRequest, attestDraw, preflightDraw } from "../src/attestor";
import { memoryEmailStore } from "../src/email";
import treasuries from "./fixtures/treasury-accounts.json";
import {
  CARD,
  fakeCc,
  fakeChain,
  NOW,
  OPEN_GATES,
  POLICY,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  setPoolFunds,
  UNSET_TREASURY,
  USDC,
  world,
} from "./support";

const TREASURY = address(REAL_QUOTE.treasury);

function treasuryAccount(delegate: Address | null, delegatedAmount: bigint) {
  const data = new Uint8Array(Buffer.from(treasuries.devnet.data, "base64"));
  const view = new DataView(data.buffer);
  view.setUint32(72, delegate ? 1 : 0, true);
  data.fill(0, 76, 108);
  if (delegate) data.set(getAddressEncoder().encode(delegate), 76);
  view.setBigUint64(121, delegatedAmount, true);
  return { address: TREASURY, owner: TOKEN_PROGRAM_ADDRESS, data };
}

async function setup(options: {
  config?: Parameters<typeof world>[0] extends infer W ? (W extends { config?: infer C } ? C : never) : never;
  allowed?: "everyone" | "otherwise";
  treasury?: ReturnType<typeof treasuryAccount> | null;
}) {
  const w = await world({ config: options.config });
  if (options.treasury) w.state.accounts.set(TREASURY, options.treasury);
  let signs = 0;
  const attestor = {
    ...w.attestor,
    signTransactions: async (...args: Parameters<typeof w.attestor.signTransactions>) => {
      signs++;
      return w.attestor.signTransactions(...args);
    },
  };
  const puts: unknown[] = [];
  const store = memoryEmailStore();
  const deps: AttestDeps = {
    attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    ...OPEN_GATES,
    allowedPlayers: options.allowed === "otherwise" ? [POLICY] : "everyone",
    allowance: options.treasury === undefined ? "off" : { treasury: TREASURY },
    emails: {
      ...store,
      put: async (r) => {
        puts.push(r);
        return store.put(r);
      },
    },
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
  return { w, deps, request, signs: () => signs, puts };
}

const reasonOf = (outcome: { ok: boolean; reason?: string }) => (outcome.ok ? "ok" : outcome.reason);

describe("the preflight and the real path say the same thing for the same inputs", () => {
  const limits = async () => (await world()).state.config.limits;
  const cases: [string, () => Promise<Parameters<typeof setup>[0]>, string][] = [
    ["a wallet off the list", async () => ({ allowed: "otherwise" }), "player-not-allowed"],
    ["Draws paused", async () => ({ config: { paused: true } }), "paused"],
    ["no Treasury", async () => ({ config: { treasury: UNSET_TREASURY } }), "treasury-not-set"],
    ["a principal below the smallest Draw", async () => ({}), "below-smallest-draw"],
    [
      "a principal above the Loan cap",
      async () => ({ config: { limits: { ...(await limits()), maxLoan: 15n * USDC } } }),
      "above-loan-cap",
    ],
    [
      "open principal over the cap",
      async () => ({ config: { outstandingPrincipal: 981n * USDC } }),
      "above-total-cap",
    ],
    [
      "forfeited principal over the cap",
      async () => ({ config: { outstandingPrincipal: 20n * USDC, forfeitedUnpaid: 970n * USDC } }),
      "above-total-cap-forfeited-principal",
    ],
    ["a principal above the share of the price", async () => ({}), "above-share-limit"],
    [
      "an allowance below the price",
      async () => ({ treasury: treasuryAccount(POLICY, REAL_PRICE - 1n) }),
      "buyback-allowance-too-low",
    ],
    [
      "an allowance with another delegate",
      async () => ({ treasury: treasuryAccount(null, 2n ** 64n - 1n) }),
      "buyback-allowance-unavailable",
    ],
  ];

  it.each(cases)("%s", async (name, make, expected) => {
    const options = await make();
    const t = await setup(options);
    let principal = 20n * USDC;
    if (expected === "below-smallest-draw") principal = 10n * USDC - 1n;
    if (expected === "above-share-limit") principal = 22_312_501n;
    // a fee ceiling that never gets in the way
    const request = { ...t.request, principal: principal.toString(), maxFee: "100000000" };
    const real = await attestDraw(request, t.deps);
    const pre = await preflightDraw(
      { player: request.player, principal: request.principal, price: REAL_PRICE.toString() },
      t.deps,
    );
    expect(reasonOf(real)).toBe(expected);
    expect(reasonOf(pre)).toBe(expected);
    expect(pre).toMatchObject({ ok: false, kind: "refused" });
    void name;
  });

  it("both pass for an ordinary request", async () => {
    const t = await setup({ treasury: treasuryAccount(POLICY, REAL_PRICE) });
    expect(reasonOf(await attestDraw(t.request, t.deps))).toBe("ok");
    expect(
      reasonOf(
        await preflightDraw(
          { player: t.request.player, principal: t.request.principal, price: REAL_PRICE.toString() },
          t.deps,
        ),
      ),
    ).toBe("ok");
  });
});

describe("what the preflight does not do", () => {
  it("signs nothing, stores nothing and fetches no blockhash, even for a request that passes", async () => {
    const t = await setup({});
    const pre = await preflightDraw({ player: t.request.player, principal: t.request.principal }, t.deps);
    expect(pre.ok).toBe(true);
    expect(t.signs()).toBe(0);
    expect(t.puts).toEqual([]);
    expect(t.w.state.blockhashCalls).toBe(0);
  });

  it("runs the allowance check only when the price is given, and the share limit likewise", async () => {
    const t = await setup({ treasury: treasuryAccount(POLICY, 0n) });
    expect(
      (await preflightDraw({ player: t.request.player, principal: t.request.principal }, t.deps)).ok,
    ).toBe(true);
    expect(
      reasonOf(
        await preflightDraw(
          { player: t.request.player, principal: t.request.principal, price: REAL_PRICE.toString() },
          t.deps,
        ),
      ),
    ).toBe("buyback-allowance-too-low");
    const share = await setup({});
    expect(
      (await preflightDraw({ player: share.request.player, principal: "22312501" }, share.deps)).ok,
    ).toBe(true);
    expect(
      reasonOf(
        await preflightDraw(
          { player: share.request.player, principal: "22312501", price: REAL_PRICE.toString() },
          share.deps,
        ),
      ),
    ).toBe("above-share-limit");
  });

  it("shows both totals on a refusal, like the real path", async () => {
    const t = await setup({
      allowed: "otherwise",
      config: { outstandingPrincipal: 5n * USDC, forfeitedUnpaid: 7n * USDC },
    });
    const pre = await preflightDraw({ player: t.request.player, principal: t.request.principal }, t.deps);
    expect(pre).toMatchObject({
      ok: false,
      totals: { outstandingPrincipal: 5n * USDC, forfeitedUnpaid: 7n * USDC, maxOutstanding: 1_000n * USDC },
    });
  });

  it("refuses a request it cannot read, and says it could not check when the chain is down", async () => {
    const t = await setup({});
    for (const bad of [
      { player: "nope", principal: "20000000" },
      { player: t.request.player, principal: "0" },
      { player: t.request.player, principal: "20000000", price: "1.5" },
    ]) {
      expect(reasonOf(await preflightDraw(bad as never, t.deps))).toBe("invalid-request");
    }
    t.w.state.failWith = new Error("rpc down");
    expect(
      await preflightDraw({ player: t.request.player, principal: t.request.principal }, t.deps),
    ).toMatchObject({
      ok: false,
      kind: "unavailable",
      reason: "chain-unreachable",
    });
  });
});

describe("the Pool's own funds limit a Draw, in the preflight and the real path alike", () => {
  it("refuses a principal above what the Pool holds, and accepts one that fits to the unit", async () => {
    const t = await setup({});
    await setPoolFunds(t.w.state, 20n * USDC);
    const fits = await preflightDraw(
      { player: t.request.player, principal: (20n * USDC).toString() },
      t.deps,
    );
    expect(fits.ok).toBe(true);
    await setPoolFunds(t.w.state, 20n * USDC - 1n);
    const short = await preflightDraw(
      { player: t.request.player, principal: (20n * USDC).toString() },
      t.deps,
    );
    expect(short).toMatchObject({ ok: false, kind: "refused", reason: "above-pool-funds" });
    const real = await attestDraw(t.request, t.deps);
    expect(real).toMatchObject({ ok: false, kind: "refused", reason: "above-pool-funds" });
    expect(t.signs()).toBe(0);
  });

  it("leaves a Pool account that is not there to the program, as before", async () => {
    const t = await setup({});
    const out = await preflightDraw({ player: t.request.player, principal: (20n * USDC).toString() }, t.deps);
    expect(out.ok).toBe(true);
  });

  it("says the chain could not be reached when the Pool's account cannot be read", async () => {
    const t = await setup({});
    const chain = { ...t.deps.chain, getAccount: async () => Promise.reject(new Error("rpc down")) };
    const out = await preflightDraw(
      { player: t.request.player, principal: (20n * USDC).toString() },
      { ...t.deps, chain },
    );
    expect(out).toMatchObject({ ok: false, kind: "unavailable", reason: "chain-unreachable" });
  });
});
