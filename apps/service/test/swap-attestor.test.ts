import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  decodePmMarket,
  type ExpectedDraw,
  PM_AMM_PROGRAM_ADDRESS,
  PM_PROTOCOL_DAO,
  pmMarketTableAddresses,
  verifyDrawTransaction,
} from "@card-margin/sdk";
import {
  type Address,
  address,
  generateKeyPairSigner,
  getAddressEncoder,
  getBase64Encoder,
  getTransactionDecoder,
  verifySignature,
} from "@solana/kit";
import { getAddressLookupTableEncoder } from "@solana-program/address-lookup-table";
import { TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { beforeAll, describe, expect, it } from "vitest";
import { type AttestDeps, type AttestOutcome, type AttestRequest, attestDraw } from "../src/attestor";
import type { RawAccount } from "../src/chain";
import { expectedQuote, parseQuote } from "../src/quote";
import { decodeV0Message, resolveAccounts } from "../src/transaction";
import {
  ata,
  CARD,
  COLLECTION,
  fakeCc,
  fakeChain,
  lookupTableFor,
  NOW,
  OPEN_GATES,
  POLICY,
  quoteWithMemo,
  REAL_PRICE,
  REAL_QUOTE,
  REAL_WINDOW_END,
  USDC,
  USDC_MINT,
  world,
} from "./support";

const ALT_PROGRAM = address("AddressLookupTab1e1111111111111111111111111");
const MARKET_TABLE = address("9SNhC8YeUQsRB1tWnUDHkBu6hG4MjcuP7wPUZq5Y7NXp");
const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";

let creator: Address;
let marketAddress: Address;
let yesMint: Address;
let noMint: Address;
let vault: Address;

beforeAll(async () => {
  [creator, marketAddress, yesMint, noMint, vault] = (
    await Promise.all(Array.from({ length: 5 }, () => generateKeyPairSigner()))
  ).map((s) => s.address);
});

/** A pm-AMM `Market` account laid out as the program stores it (443 bytes), open from an hour ago for twelve hours. */
function marketAccount(
  fields: Partial<{
    authority: Address;
    collateralMint: Address;
    start: bigint;
    end: bigint;
    liquidity: bigint;
    resolved: boolean;
  }> = {},
): RawAccount {
  const data = new Uint8Array(443);
  const view = new DataView(data.buffer);
  data.set([219, 190, 213, 55, 0, 227, 198, 154]);
  const put = (at: number, a: Address) => data.set(getAddressEncoder().encode(a), at);
  put(8, fields.authority ?? creator);
  put(48, fields.collateralMint ?? USDC_MINT);
  put(80, yesMint);
  put(112, noMint);
  put(144, vault);
  view.setBigInt64(176, fields.start ?? NOW - 3_600n, true);
  view.setBigInt64(184, fields.end ?? NOW + 11n * 3_600n, true);
  // l_zero, an I80F48 in a u128: 25 whole units of liquidity
  view.setBigUint64(192 + 6, fields.liquidity ?? 25n, true);
  data[312] = fields.resolved ? 1 : 0;
  data[313] = fields.resolved ? 1 : 0;
  return { address: marketAddress, owner: PM_AMM_PROGRAM_ADDRESS, data };
}

const tokenAccount = (at: Address): RawAccount => ({
  address: at,
  owner: TOKEN_PROGRAM_ADDRESS,
  data: new Uint8Array(165),
});

function tableAccount(addresses: Address[], deactivated = false): RawAccount {
  const data = new Uint8Array(
    getAddressLookupTableEncoder().encode({
      deactivationSlot: deactivated ? 100n : 2n ** 64n - 1n,
      lastExtendedSlot: 10n,
      lastExtendedSlotStartIndex: 0,
      authority: creator,
      addresses,
    }),
  );
  return { address: MARKET_TABLE, owner: ALT_PROGRAM, data };
}

async function setup(options: { market?: RawAccount | null; table?: RawAccount | null } = {}) {
  const w = await world();
  let signs = 0;
  const attestor = {
    ...w.attestor,
    signTransactions: async (...args: Parameters<typeof w.attestor.signTransactions>) => {
      signs++;
      return w.attestor.signTransactions(...args);
    },
  };
  const market = options.market === undefined ? marketAccount() : options.market;
  const decoded = decodePmMarket(marketAddress, marketAccount().data);
  const tableAddresses = await pmMarketTableAddresses(decoded);
  const table = options.table === undefined ? tableAccount(tableAddresses) : options.table;
  if (market) w.state.accounts.set(marketAddress, market);
  if (table) w.state.accounts.set(MARKET_TABLE, table);
  for (const owner of [PM_PROTOCOL_DAO, creator]) {
    const at = await ata(owner);
    w.state.accounts.set(at, tokenAccount(at));
  }
  const drawTables = await lookupTableFor();
  const deps: AttestDeps = {
    attestor,
    chain: fakeChain(w.state),
    cc: fakeCc({ kind: "window", windowEnd: REAL_WINDOW_END, price: REAL_PRICE }),
    now: () => NOW,
    lookupTables: drawTables,
    pm: { creator, table: MARKET_TABLE },
    ...OPEN_GATES,
  };
  const request: AttestRequest = {
    card: CARD,
    player: w.player.address,
    principal: (20n * USDC).toString(),
    termsVersion: 3,
    maxFee: "200000",
    minDeadline: (NOW + 900n).toString(),
    quote: REAL_QUOTE,
    swap: { market: marketAddress, side: "yes", minOutput: "30000000" },
  };
  const parsed = parseQuote(REAL_QUOTE);
  if ("error" in parsed) throw new Error(parsed.error);
  const expected: ExpectedDraw = {
    player: w.player.address,
    attestor: w.attestor.address,
    card: CARD,
    collection: COLLECTION,
    ccPolicy: POLICY,
    usdcMint: USDC_MINT,
    principal: 20n * USDC,
    expectedLoanNumber: 2n,
    termsVersion: 3,
    maxFee: 200_000n,
    minDeadline: NOW + 900n,
    windowEnd: REAL_WINDOW_END,
    quote: expectedQuote(parsed.quote),
    lookupTables: { ...drawTables, [MARKET_TABLE]: tableAddresses },
    swap: { market: decoded, side: "yes", minOutput: 30_000_000n },
  };
  return { ...w, deps, request, expected, market: decoded, signs: () => signs };
}

function decode(wire: string) {
  const tx = getTransactionDecoder().decode(new Uint8Array(getBase64Encoder().encode(wire)));
  return { tx, message: decodeV0Message(tx.messageBytes) };
}

function refusedUnsigned(outcome: AttestOutcome, reason: string, signs: number) {
  expect(outcome).toMatchObject({ ok: false, kind: "refused", reason });
  expect(signs).toBe(0);
}

describe("a Draw that carries the Player's bet", () => {
  it("is signed with the bet after it, and the browser's own check accepts it", async () => {
    const t = await setup();
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(`refused: ${outcome.reason}: ${outcome.message}`);
    const { tx, message } = decode(outcome.transaction);
    const programs = message.instructions.map((i) => message.staticAccounts[i.programAddressIndex]);
    expect(programs).toEqual([
      COMPUTE_BUDGET,
      ED25519,
      CARD_MARGIN_PROGRAM_ADDRESS,
      ATA_PROGRAM,
      ATA_PROGRAM,
      PM_AMM_PROGRAM_ADDRESS,
    ]);
    expect(message.addressTableLookups?.map((l) => l.lookupTableAddress).sort()).toEqual(
      [...Object.keys(t.deps.lookupTables ?? {}), MARKET_TABLE].sort(),
    );
    expect(outcome.swap).toEqual({ table: MARKET_TABLE });
    expect(await verifyDrawTransaction(tx, t.expected)).toEqual({ ok: true });
    const signature = tx.signatures[t.attestor.address];
    expect(await verifySignature(t.attestor.keyPair.publicKey, signature as never, tx.messageBytes)).toBe(
      true,
    );
    expect(tx.messageBytes.length + 1 + 2 * 64).toBeLessThanOrEqual(1_232);
  });

  it("creates only the Player's YES or NO token account that is missing", async () => {
    const t = await setup();
    const yes = await ata(t.player.address, yesMint);
    t.state.accounts.set(yes, tokenAccount(yes));
    const outcome = await attestDraw(t.request, t.deps);
    if (!outcome.ok) throw new Error(outcome.reason);
    const { tx, message } = decode(outcome.transaction);
    const accounts = resolveAccounts(message, t.expected.lookupTables ?? {});
    const creates = message.instructions.filter(
      (i) => message.staticAccounts[i.programAddressIndex] === ATA_PROGRAM,
    );
    expect(creates.map((i) => accounts[i.accountIndices?.[3] ?? -1])).toEqual([noMint]);
    expect(await verifyDrawTransaction(tx, t.expected)).toEqual({ ok: true });
  });

  it("refuses, unsigned, a market that is not ours or not in our currency", async () => {
    const stranger = (await generateKeyPairSigner()).address;
    for (const market of [
      marketAccount({ authority: stranger }),
      marketAccount({ collateralMint: stranger }),
      { ...marketAccount(), owner: stranger },
      null,
    ]) {
      const t = await setup({ market });
      refusedUnsigned(await attestDraw(t.request, t.deps), "swap-market-invalid", t.signs());
    }
  });

  it("refuses, unsigned, a market that has closed, has a result, has not opened or has no liquidity", async () => {
    for (const market of [
      marketAccount({ end: NOW }),
      marketAccount({ resolved: true }),
      marketAccount({ start: NOW + 60n }),
      marketAccount({ liquidity: 0n }),
    ]) {
      const t = await setup({ market });
      refusedUnsigned(await attestDraw(t.request, t.deps), "swap-market-closed", t.signs());
    }
  });

  it("refuses a minimum that is not a positive whole number, or a side that is neither YES nor NO", async () => {
    const t = await setup();
    for (const swap of [
      { market: marketAddress, side: "yes", minOutput: "0" },
      { market: marketAddress, side: "yes", minOutput: "1.5" },
      // one above u64::MAX: the swap's minimum is a u64
      { market: marketAddress, side: "yes", minOutput: "18446744073709551616" },
      { market: marketAddress, side: "maybe", minOutput: "1" },
      { market: "not-an-address", side: "yes", minOutput: "1" },
    ]) {
      refusedUnsigned(
        await attestDraw({ ...t.request, swap: swap as AttestRequest["swap"] }, t.deps),
        "invalid-request",
        t.signs(),
      );
    }
  });

  it("is unavailable, unsigned, when the bet cannot ride with the Draw: nothing is borrowed for it", async () => {
    const off = await setup();
    refusedUnsigned(
      await attestDraw(off.request, { ...off.deps, pm: undefined }),
      "swap-unavailable",
      off.signs(),
    );
    const all = await pmMarketTableAddresses(decodePmMarket(marketAddress, marketAccount().data));
    // each table fails one condition only: missing, empty, deactivated (with every address), not a lookup table
    for (const table of [
      null,
      tableAccount([]),
      tableAccount(all, true),
      { ...tableAccount(all), owner: creator },
    ]) {
      const t = await setup({ table });
      refusedUnsigned(await attestDraw(t.request, t.deps), "swap-unavailable", t.signs());
    }
    const noFeeAccount = await setup();
    noFeeAccount.state.accounts.delete(await ata(creator));
    refusedUnsigned(
      await attestDraw(noFeeAccount.request, noFeeAccount.deps),
      "swap-unavailable",
      noFeeAccount.signs(),
    );
  });

  it("is too large, unsigned, with a Quote memo at its 256-byte bound", async () => {
    const t = await setup();
    const quote = await quoteWithMemo(256);
    refusedUnsigned(await attestDraw({ ...t.request, quote }, t.deps), "swap-too-large", t.signs());
  });

  it("refuses the market's own creator as closed once their market has closed", async () => {
    const own = await setup();
    own.state.accounts.set(marketAddress, marketAccount({ authority: own.player.address, end: NOW }));
    refusedUnsigned(
      await attestDraw(own.request, {
        ...own.deps,
        pm: { creator: own.player.address, table: MARKET_TABLE },
      }),
      "swap-market-closed",
      own.signs(),
    );
  });

  it("refuses the market's own creator as unavailable: their buy leaves out their own fee account, which the bundle names", async () => {
    const own = await setup();
    own.state.accounts.set(marketAddress, marketAccount({ authority: own.player.address }));
    refusedUnsigned(
      await attestDraw(own.request, {
        ...own.deps,
        pm: { creator: own.player.address, table: MARKET_TABLE },
      }),
      "swap-unavailable",
      own.signs(),
    );
  });

  it("says, when a bet cannot ride with its Draw, that nothing is borrowed for it, never to borrow first and bet after", async () => {
    const off = await setup();
    const unavailable = await attestDraw(off.request, { ...off.deps, pm: undefined });
    const large = await attestDraw({ ...off.request, quote: await quoteWithMemo(256) }, off.deps);
    for (const outcome of [unavailable, large]) {
      if (outcome.ok) throw new Error("signed");
      expect(outcome.message).toMatch(/nothing is borrowed for it/);
      expect(outcome.message).not.toMatch(/Borrow first|then bet|then place/i);
    }
  });
});
