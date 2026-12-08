import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  AccountRole,
  type Address,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createNoopSigner,
  createTransactionMessage,
  generateKeyPairSigner,
  type Instruction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
} from "@solana/kit";
import {
  getSetComputeUnitLimitInstruction,
  getSetComputeUnitPriceInstruction,
} from "@solana-program/compute-budget";
import {
  findAssociatedTokenPda,
  getApproveInstruction,
  getCreateAssociatedTokenIdempotentInstruction,
  getTransferInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { beforeAll, describe, expect, it } from "vitest";
import {
  BUNDLE_COMPUTE_UNIT_LIMIT,
  type CompressedCard,
  type ExpectedDraw,
  findPoolTokenAddress,
  getDrawCompressedInstructions,
  getDrawInstructions,
  getDrawLegacyInstructions,
  getDrawPnftInstructions,
  getJoinSplitInstructionAsync,
  getLookupTableAddresses,
  getPmSwapInstructions,
  PACKET_LIMIT,
  type PmMarket,
  pmMarketTableAddresses,
  readCompressedCard,
  STANDARD_COMPRESSED,
  STANDARD_LEGACY,
  STANDARD_PNFT,
  TERMS_VERSION,
  transactionSize,
  verifyDrawTransaction,
} from "../src";

const ED25519 = "Ed25519SigVerify111111111111111111111111111";
const USDC_MINT = address("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const BLOCKHASH = {
  blockhash: "4NCYB3kRT8sCNodPNuCZo8VUh4xqpxM4iPDvpnZhYfPw" as never,
  lastValidBlockHeight: 1n,
};

let player: Address;
let attestor: Address;
let card: Address;
let collection: Address;
let ccPolicy: Address;
let stranger: Address;
let expected: ExpectedDraw;
let draw: Instruction[];

const quote = {
  price: "51000000",
  expiresAt: 1_900_000_000,
  quoteId: "1",
  destinationOwner: "11111111111111111111111111111111",
  memo: "memo",
  ed25519Instruction: { programId: ED25519, data: "AQAAAAAAAAA=" },
};

async function build(
  instructions: Instruction[],
  options: { feePayer?: Address; lookup?: Record<Address, Address[]> } = {},
) {
  let message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(createNoopSigner(options.feePayer ?? player), m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
  );
  if (options.lookup)
    message = compressTransactionMessageUsingAddressLookupTables(message, options.lookup) as never;
  return compileTransaction(message);
}

const swapped = (index: number, to: Address): Instruction => {
  const last = draw[2] as Instruction & { accounts: { address: Address }[] };
  return {
    ...last,
    accounts: last.accounts.map((a, i) => (i === index ? { ...a, address: to } : a)),
  } as Instruction;
};

beforeAll(async () => {
  [player, attestor, card, collection, ccPolicy, stranger] = (
    await Promise.all(Array.from({ length: 6 }, () => generateKeyPairSigner()))
  ).map((s) => s.address) as Address[];
  const [playerToken] = await findAssociatedTokenPda({
    owner: player,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: USDC_MINT,
  });
  expected = {
    player,
    attestor,
    card,
    collection,
    ccPolicy,
    usdcMint: USDC_MINT,
    principal: 30_000_000n,
    expectedLoanNumber: 12n,
    termsVersion: TERMS_VERSION,
    maxFee: 300_000n,
    minDeadline: 1_800_000_000n,
    windowEnd: 1_800_100_000n,
    quote: {
      price: 51_000_000n,
      expiresAt: 1_900_000_000n,
      quoteId: 1n,
      destinationOwner: address("11111111111111111111111111111111"),
      memo: "memo",
      ed25519Data: quote.ed25519Instruction.data,
    },
  };
  draw = await getDrawInstructions({
    player: createNoopSigner(player),
    attestor: createNoopSigner(attestor),
    card,
    collection,
    ccPolicy,
    usdcMint: USDC_MINT,
    poolToken: await findPoolTokenAddress(USDC_MINT),
    playerToken,
    expectedLoanNumber: expected.expectedLoanNumber,
    termsVersion: expected.termsVersion,
    maxFee: expected.maxFee,
    minDeadline: expected.minDeadline,
    principal: expected.principal,
    quote,
    windowEnd: 1_800_100_000n,
  });
});

describe("a Draw is checked as exactly a Draw, before anything is signed", () => {
  it("accepts the Draw the SDK builds for these inputs", async () => {
    expect(await verifyDrawTransaction(await build(draw), expected)).toEqual({ ok: true });
  });

  it("refuses a correct draw followed by a USDC transfer and an unlimited approve, both signed by the Player", async () => {
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    const [strangerToken] = await findAssociatedTokenPda({
      owner: stranger,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    const drain = [
      getTransferInstruction({
        source: playerToken,
        destination: strangerToken,
        authority: createNoopSigner(player),
        amount: 1_000_000_000n,
      }),
      getApproveInstruction({
        source: playerToken,
        delegate: stranger,
        owner: createNoopSigner(player),
        amount: 2n ** 64n - 1n,
      }),
    ];
    const result = await verifyDrawTransaction(await build([...draw, ...drain]), expected);
    expect(result).toMatchObject({ ok: false, field: "instructions" });
  });

  it("refuses an extra instruction before the draw", async () => {
    const [budget, verification, last] = draw as [Instruction, Instruction, Instruction];
    const extra = getSetComputeUnitPriceInstruction({ microLamports: 1n });
    expect(
      await verifyDrawTransaction(await build([extra, budget, verification, last]), expected),
    ).toMatchObject({ ok: false, field: "instructions" });
  });

  it("refuses a unit price in place of the unit limit", async () => {
    const [, verification, last] = draw as [Instruction, Instruction, Instruction];
    const price = getSetComputeUnitPriceInstruction({ microLamports: 5_000_000_000n });
    expect(await verifyDrawTransaction(await build([price, verification, last]), expected)).toMatchObject({
      ok: false,
      field: "computeBudget",
    });
  });

  it("refuses a third signer", async () => {
    const last = draw[2] as Instruction & { accounts: unknown[] };
    const extraSigner = { address: stranger, role: 3, signer: createNoopSigner(stranger) };
    const withThird = { ...last, accounts: [...last.accounts, extraSigner] } as Instruction;
    const result = await verifyDrawTransaction(
      await build([draw[0] as Instruction, draw[1] as Instruction, withThird]),
      expected,
    );
    expect(result).toMatchObject({ ok: false, field: "signers" });
  });

  it("refuses a second signer that is not the Config's Attestor", async () => {
    const other = { ...expected, attestor: stranger };
    expect(await verifyDrawTransaction(await build(draw), other)).toMatchObject({
      ok: false,
      field: "signers",
    });
  });

  it("refuses a fee payer that is not the Player", async () => {
    expect(await verifyDrawTransaction(await build(draw, { feePayer: stranger }), expected)).toMatchObject({
      ok: false,
      field: "signers",
    });
  });

  it("refuses the draw when any one of its accounts is swapped, each in turn", async () => {
    const accounts = (draw[2] as Instruction & { accounts: { address: Address }[] }).accounts;
    expect(accounts.length).toBeGreaterThan(12);
    for (let i = 0; i < accounts.length; i++) {
      const result = await verifyDrawTransaction(
        await build([draw[0] as Instruction, draw[1] as Instruction, swapped(i, stranger)]),
        expected,
      );
      expect(result.ok, `account ${i} swapped`).toBe(false);
      if (!result.ok && i >= 2 && !["accounts", "signers"].includes(result.field))
        throw new Error(`account ${i}: ${result.field}`);
      if (!result.ok && i >= 2) expect(["accounts", "signers"]).toContain(result.field);
    }
  });

  it("refuses a lookup table that was not given, and one whose content hides a different account", async () => {
    const card2 = (draw[2] as Instruction & { accounts: { address: Address }[] }).accounts[7]
      ?.address as Address;
    const table = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
    const lookup = { [table]: [card2, USDC_MINT, ccPolicy, collection] };
    const tx = await build(draw, { lookup });
    expect(await verifyDrawTransaction(tx, expected)).toMatchObject({ ok: false, field: "lookupTable" });
    expect(await verifyDrawTransaction(tx, { ...expected, lookupTables: lookup })).toEqual({ ok: true });
    const lying = { [table]: [stranger, USDC_MINT, ccPolicy, collection] };
    expect(await verifyDrawTransaction(tx, { ...expected, lookupTables: lying })).toMatchObject({
      ok: false,
      field: "accounts",
    });
  });

  const values: [string, Partial<Omit<ExpectedDraw, "standard" | "collection">>][] = [
    ["termsVersion", { termsVersion: 1 }],
    ["maxFee", { maxFee: 900_000n }],
    ["minDeadline", { minDeadline: 1_700_000_000n }],
    ["principal", { principal: 31_000_000n }],
    ["loanNumber", { expectedLoanNumber: 13n }],
  ];
  for (const [field, change] of values) {
    it(`refuses when only the ${field} differs from what was shown`, async () => {
      expect(await verifyDrawTransaction(await build(draw), { ...expected, ...change })).toMatchObject({
        ok: false,
        field,
      });
    });
  }
});

describe("the Quote and the window end, which every caller must give", () => {
  const known = () => expected;

  it("accepts the Draw built from exactly them", async () => {
    expect(await verifyDrawTransaction(await build(draw), known())).toEqual({ ok: true });
  });

  it("refuses a window end other than the one the Collector Crypt read gave", async () => {
    expect(
      await verifyDrawTransaction(await build(draw), { ...known(), windowEnd: 1_800_100_001n }),
    ).toMatchObject({
      ok: false,
      field: "windowEnd",
    });
  });

  it("refuses each Quote field that differs, and an Ed25519 instruction that is not the Quote's own", async () => {
    const base = known();
    for (const change of [
      { price: 51_000_001n },
      { expiresAt: 1_900_000_001n },
      { quoteId: 2n },
      { destinationOwner: stranger },
      { memo: "other" },
    ]) {
      expect(
        await verifyDrawTransaction(await build(draw), { ...base, quote: { ...base.quote, ...change } }),
      ).toMatchObject({
        ok: false,
        field: "quote",
      });
    }
    expect(
      await verifyDrawTransaction(await build(draw), {
        ...base,
        quote: { ...base.quote, ed25519Data: "AAAAAAAAAAA=" },
      }),
    ).toMatchObject({ ok: false, field: "verification" });
  });

  it("refuses a `draw` that points at an Ed25519 instruction other than the one right before it", async () => {
    const last = draw[2] as Instruction & { data: Uint8Array };
    const bad = new Uint8Array(last.data);
    bad[bad.length - 2] = 0;
    expect(
      await verifyDrawTransaction(
        await build([draw[0], draw[1], { ...last, data: bad }] as Instruction[]),
        expected,
      ),
    ).toMatchObject({
      ok: false,
      field: "verification",
    });
  });
});

describe("the Quote and the window end cannot be left out", () => {
  it("does not type-check without them", () => {
    // @ts-expect-error `windowEnd` and `quote` are required in what is expected
    const missing: ExpectedDraw = { ...expected, windowEnd: undefined, quote: undefined };
    expect(missing).toBeDefined();
    const { windowEnd: _w, quote: _q, ...rest } = expected;
    // @ts-expect-error the same, by leaving the two keys out
    const left: ExpectedDraw = rest;
    expect(left).toBeDefined();
  });
});

describe("a pNFT Draw is checked by the same function", () => {
  let pnftDraw: Instruction[];
  let pnftExpected: ExpectedDraw;

  beforeAll(async () => {
    const { collection: _unused, ...rest } = expected;
    pnftExpected = { ...rest, standard: STANDARD_PNFT };
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    pnftDraw = await getDrawPnftInstructions({
      player: createNoopSigner(player),
      attestor: createNoopSigner(attestor),
      card,
      ccPolicy,
      usdcMint: USDC_MINT,
      playerToken,
      expectedLoanNumber: expected.expectedLoanNumber,
      termsVersion: expected.termsVersion,
      maxFee: expected.maxFee,
      minDeadline: expected.minDeadline,
      principal: expected.principal,
      quote,
      windowEnd: 1_800_100_000n,
    });
  });

  const swappedPnft = (index: number, to: Address): Instruction => {
    const last = pnftDraw[2] as Instruction & { accounts: { address: Address }[] };
    return {
      ...last,
      accounts: last.accounts.map((a, i) => (i === index ? { ...a, address: to } : a)),
    } as Instruction;
  };

  it("accepts the draw_pnft the SDK builds, and refuses it when a Core Draw was expected", async () => {
    expect(await verifyDrawTransaction(await build(pnftDraw), pnftExpected)).toEqual({ ok: true });
    expect(await verifyDrawTransaction(await build(pnftDraw), expected)).toMatchObject({
      ok: false,
      field: "instructions",
      detail: "the last instruction is not a draw",
    });
  });

  it("refuses a Core draw when a pNFT Draw was expected", async () => {
    expect(await verifyDrawTransaction(await build(draw), pnftExpected)).toMatchObject({
      ok: false,
      field: "instructions",
      detail: "the last instruction is not a draw_pnft",
    });
  });

  it("refuses the draw_pnft when any one of its accounts is swapped, each in turn", async () => {
    const last = pnftDraw[2] as Instruction & { accounts: unknown[] };
    for (let i = 0; i < last.accounts.length; i++) {
      const bad = await verifyDrawTransaction(
        await build([pnftDraw[0], pnftDraw[1], swappedPnft(i, stranger)] as Instruction[]),
        pnftExpected,
      );
      expect(bad, `account ${i}`).toMatchObject({ ok: false });
    }
  });

  it("refuses a draw_pnft whose terms differ from what was shown, and one for another Card", async () => {
    expect(
      await verifyDrawTransaction(await build(pnftDraw), { ...pnftExpected, maxFee: expected.maxFee - 1n }),
    ).toMatchObject({ ok: false, field: "maxFee" });
    expect(
      await verifyDrawTransaction(await build(pnftDraw), { ...pnftExpected, card: stranger }),
    ).toMatchObject({
      ok: false,
      field: "accounts",
    });
  });

  it("does not take a collection for a pNFT, and requires one for a Core Card", () => {
    // @ts-expect-error a Core Draw names its collection
    const core: ExpectedDraw = { ...expected, collection: undefined };
    // @ts-expect-error a pNFT Draw has no collection
    const pnft: ExpectedDraw = { ...pnftExpected, collection };
    expect([core, pnft]).toHaveLength(2);
  });
});

describe("a Draw with the bet it pays for, checked as exactly that Draw and that swap", () => {
  let market: PmMarket;
  let withSwap: ExpectedDraw;
  let bundled: Instruction[];
  let tables: Record<Address, Address[]>;
  const SETTLE_TABLE = address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs");
  const MARKET_TABLE = address("9SNhC8YeUQsRB1tWnUDHkBu6hG4MjcuP7wPUZq5Y7NXp");
  const swapFor = (options: Partial<Parameters<typeof getPmSwapInstructions>[0]> = {}) =>
    getPmSwapInstructions({
      player,
      market,
      side: "yes",
      amountIn: expected.principal,
      minOutput: 55_000_000n,
      create: { yes: false, no: false },
      ...options,
    });

  beforeAll(async () => {
    const keys = (await Promise.all(Array.from({ length: 8 }, () => generateKeyPairSigner()))).map(
      (s) => s.address,
    );
    market = {
      address: keys[0] as Address,
      authority: keys[1] as Address,
      collateralMint: USDC_MINT,
      yesMint: keys[2] as Address,
      noMint: keys[3] as Address,
      vault: keys[4] as Address,
      startTs: 1_700_000_000n,
      endTs: 1_800_000_000n,
      liquidity: 1n << 52n,
      resolved: false,
      winningSide: 0,
      group: address("11111111111111111111111111111111"),
    };
    withSwap = { ...expected, swap: { market, side: "yes", minOutput: 55_000_000n } };
    bundled = [
      getSetComputeUnitLimitInstruction({ units: BUNDLE_COMPUTE_UNIT_LIMIT }),
      ...draw.slice(1),
    ] as Instruction[];
    tables = {
      [SETTLE_TABLE]: await getLookupTableAddresses({
        usdcMint: USDC_MINT,
        ccPolicy,
        laneTreasury: keys[5] as Address,
        rentVault: keys[6] as Address,
        collection,
      }),
      [MARKET_TABLE]: await pmMarketTableAddresses(market),
    };
  });

  it("accepts the Draw followed by the swap of the whole principal into the side the Player chose", async () => {
    const tx = await build([...bundled, ...(await swapFor())]);
    expect(await verifyDrawTransaction(tx, withSwap)).toEqual({ ok: true });
  });

  it("accepts the swap after creating the Player's YES and NO token accounts", async () => {
    for (const create of [
      { yes: true, no: true },
      { yes: true, no: false },
      { yes: false, no: true },
    ]) {
      const tx = await build([...bundled, ...(await swapFor({ create }))]);
      expect(await verifyDrawTransaction(tx, withSwap), JSON.stringify(create)).toEqual({ ok: true });
    }
  });

  it("fits in one packet with a real Quote, both token accounts created, through the Draw's and the market's tables", async () => {
    const realQuote = {
      ...quote,
      memo: "cc-4c0648f2-cf39-4620-9c24-c12faf349f2b:buyback",
      ed25519Instruction: { programId: ED25519, data: Buffer.alloc(144, 7).toString("base64") },
    };
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    const realDraw = await getDrawInstructions({
      player: createNoopSigner(player),
      attestor: createNoopSigner(attestor),
      card,
      collection,
      ccPolicy,
      usdcMint: USDC_MINT,
      poolToken: await findPoolTokenAddress(USDC_MINT),
      playerToken,
      expectedLoanNumber: expected.expectedLoanNumber,
      termsVersion: expected.termsVersion,
      maxFee: expected.maxFee,
      minDeadline: expected.minDeadline,
      principal: expected.principal,
      quote: realQuote,
      windowEnd: expected.windowEnd,
      computeUnitLimit: BUNDLE_COMPUTE_UNIT_LIMIT,
    });
    const tx = await build([...realDraw, ...(await swapFor({ create: { yes: true, no: true } }))], {
      lookup: tables,
    });
    expect(transactionSize(tx)).toBeLessThanOrEqual(PACKET_LIMIT);
    const real = {
      ...withSwap,
      lookupTables: tables,
      quote: { ...withSwap.quote, memo: realQuote.memo, ed25519Data: realQuote.ed25519Instruction.data },
    };
    expect(await verifyDrawTransaction(tx, real)).toEqual({ ok: true });
  });

  it("refuses a swap whose side, amount, minimum or market is not the one the Player chose", async () => {
    const other = { ...market, address: stranger };
    for (const [why, options] of [
      ["side", { side: "no" as const }],
      ["amount", { amountIn: expected.principal - 1n }],
      ["minimum", { minOutput: 54_999_999n }],
      ["market", { market: other }],
    ] as const) {
      const tx = await build([...bundled, ...(await swapFor(options))]);
      expect(await verifyDrawTransaction(tx, withSwap), why).toMatchObject({ ok: false, field: "swap" });
    }
  });

  it("refuses the plain Draw when the swap was expected, and the Draw with a swap when none was", async () => {
    expect(await verifyDrawTransaction(await build(bundled), withSwap)).toMatchObject({
      ok: false,
      field: "instructions",
    });
    expect(
      await verifyDrawTransaction(await build([...bundled, ...(await swapFor())]), expected),
    ).toMatchObject({ ok: false, field: "instructions" });
  });

  it("refuses anything else beside the swap: a USDC transfer, a second swap, a token account for someone else", async () => {
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    const transfer = getTransferInstruction({
      source: playerToken,
      destination: stranger,
      authority: createNoopSigner(player),
      amount: 1n,
    });
    const [swap] = await swapFor();
    const [strangerAta] = await findAssociatedTokenPda({
      owner: stranger,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: market.yesMint,
    });
    const strangerCreate = getCreateAssociatedTokenIdempotentInstruction({
      payer: createNoopSigner(player),
      ata: strangerAta,
      owner: stranger,
      mint: market.yesMint,
    });
    for (const [why, tail] of [
      ["transfer before", [transfer, swap]],
      ["transfer after", [swap, transfer]],
      ["two swaps", [swap, swap]],
      ["someone else's account", [strangerCreate, swap]],
    ] as const) {
      const tx = await build([...bundled, ...(tail as readonly Instruction[])]);
      expect(await verifyDrawTransaction(tx, withSwap), why).toMatchObject({ ok: false, field: "swap" });
    }
  });

  it("refuses a bet whose compute limit is the plain Draw's, too low for the swap", async () => {
    const tx = await build([...draw, ...(await swapFor())]);
    expect(await verifyDrawTransaction(tx, withSwap)).toMatchObject({ ok: false, field: "computeBudget" });
  });

  it("refuses a message that makes an account writable that no instruction writes, or the Attestor writable", async () => {
    const [swap] = (await swapFor()) as [Instruction & { accounts: { address: Address; role: number }[] }];
    const mintWritable = {
      ...swap,
      accounts: swap.accounts.map((a, i) => (i === 2 ? { ...a, role: AccountRole.WRITABLE } : a)),
    } as Instruction;
    expect(await verifyDrawTransaction(await build([...bundled, mintWritable]), withSwap)).toMatchObject({
      ok: false,
      field: "accounts",
    });
    const last = draw[2] as Instruction & { accounts: { address: Address; role: number }[] };
    const attestorWritable = {
      ...last,
      accounts: last.accounts.map((a) =>
        a.address === attestor ? { ...a, role: AccountRole.WRITABLE_SIGNER } : a,
      ),
    } as Instruction;
    expect(
      await verifyDrawTransaction(
        await build([draw[0], draw[1], attestorWritable] as Instruction[]),
        expected,
      ),
    ).toMatchObject({ ok: false, field: "accounts" });
  });
});

describe("a Draw with the Pack Split seat it pays for, checked as exactly that Draw and that join", () => {
  let split: Address;
  let withSplit: ExpectedDraw;
  let bundled: Instruction[];
  const joinFor = async (options: Partial<Parameters<typeof getJoinSplitInstructionAsync>[0]> = {}) => {
    const at = (options.split as Address | undefined) ?? split;
    const [escrow] = await findAssociatedTokenPda({
      owner: at,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    return (await getJoinSplitInstructionAsync({
      player: createNoopSigner(player),
      split: at,
      escrow,
      playerToken,
      usdcMint: USDC_MINT,
      answer: 1,
      price: expected.principal,
      ...options,
    })) as Instruction;
  };

  beforeAll(async () => {
    split = (await generateKeyPairSigner()).address;
    withSplit = { ...expected, split: { split, answer: 1 } };
    bundled = [
      getSetComputeUnitLimitInstruction({ units: BUNDLE_COMPUTE_UNIT_LIMIT }),
      ...draw.slice(1),
    ] as Instruction[];
  });

  it("accepts the Draw followed by taking the chosen answer of that split for the whole principal", async () => {
    const tx = await build([...bundled, await joinFor()]);
    expect(await verifyDrawTransaction(tx, withSplit)).toEqual({ ok: true });
  });

  it("refuses a join of another split, another answer or another price", async () => {
    for (const [why, options] of [
      ["split", { split: stranger }],
      ["answer", { answer: 0 }],
      ["price", { price: expected.principal - 1n }],
    ] as const) {
      const tx = await build([...bundled, await joinFor(options)]);
      expect(await verifyDrawTransaction(tx, withSplit), why).toMatchObject({ ok: false, field: "split" });
    }
  });

  it("refuses the plain Draw when a seat was expected, and the Draw with a seat when none was", async () => {
    expect(await verifyDrawTransaction(await build(bundled), withSplit)).toMatchObject({
      ok: false,
      field: "instructions",
    });
    expect(await verifyDrawTransaction(await build([...bundled, await joinFor()]), expected)).toMatchObject({
      ok: false,
      field: "instructions",
    });
  });

  it("refuses anything beside the join: a second join, or a USDC transfer", async () => {
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    const transfer = getTransferInstruction({
      source: playerToken,
      destination: stranger,
      authority: createNoopSigner(player),
      amount: 1n,
    });
    const join = await joinFor();
    for (const [why, tail] of [
      ["two joins", [join, join]],
      ["transfer after", [join, transfer]],
    ] as const) {
      const tx = await build([...bundled, ...(tail as readonly Instruction[])]);
      expect((await verifyDrawTransaction(tx, withSplit)).ok, why).toBe(false);
    }
    const instead = await build([...bundled, transfer]);
    expect(await verifyDrawTransaction(instead, withSplit)).toMatchObject({ ok: false, field: "split" });
  });

  it("refuses a seat whose compute limit is the plain Draw's", async () => {
    const tx = await build([...draw, await joinFor()]);
    expect(await verifyDrawTransaction(tx, withSplit)).toMatchObject({ ok: false, field: "computeBudget" });
  });

  it("fits a Draw and its seat in one transaction with the Draw's lookup table", async () => {
    const tables = {
      [address("Ck24TLt6CTpYRxnw9E1kzDibNXJuhyoJR6gPiKscs4Rs")]: await getLookupTableAddresses({
        usdcMint: USDC_MINT,
        ccPolicy,
        laneTreasury: stranger,
        rentVault: stranger,
        collection,
      }),
    };
    const tx = await build([...bundled, await joinFor()], { lookup: tables });
    expect(transactionSize(tx)).toBeLessThanOrEqual(PACKET_LIMIT);
    expect(await verifyDrawTransaction(tx, { ...withSplit, lookupTables: tables })).toEqual({ ok: true });
  });
});

describe("a legacy NFT Draw is checked by the same function", () => {
  let legacyDraw: Instruction[];
  let legacyExpected: ExpectedDraw;

  beforeAll(async () => {
    const { collection: _unused, ...rest } = expected;
    legacyExpected = { ...rest, standard: STANDARD_LEGACY };
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    legacyDraw = await getDrawLegacyInstructions({
      player: createNoopSigner(player),
      attestor: createNoopSigner(attestor),
      card,
      ccPolicy,
      usdcMint: USDC_MINT,
      playerToken,
      expectedLoanNumber: expected.expectedLoanNumber,
      termsVersion: expected.termsVersion,
      maxFee: expected.maxFee,
      minDeadline: expected.minDeadline,
      principal: expected.principal,
      quote,
      windowEnd: 1_800_100_000n,
    });
  });

  it("accepts the draw_legacy the SDK builds, and refuses it when a Core or a pNFT Draw was expected", async () => {
    expect(await verifyDrawTransaction(await build(legacyDraw), legacyExpected)).toEqual({ ok: true });
    const { collection: _c, ...rest } = expected;
    for (const [other, name] of [
      [expected, "draw"],
      [{ ...rest, standard: STANDARD_PNFT }, "draw_pnft"],
    ] as const) {
      expect(await verifyDrawTransaction(await build(legacyDraw), other as ExpectedDraw)).toMatchObject({
        ok: false,
        field: "instructions",
        detail: `the last instruction is not a ${name}`,
      });
    }
  });

  it("refuses a Core draw when a legacy Draw was expected", async () => {
    expect(await verifyDrawTransaction(await build(draw), legacyExpected)).toMatchObject({
      ok: false,
      field: "instructions",
      detail: "the last instruction is not a draw_legacy",
    });
  });

  it("refuses the draw_legacy when any one of its accounts is swapped, each in turn", async () => {
    const last = legacyDraw[2] as Instruction & { accounts: { address: Address }[] };
    for (let i = 0; i < last.accounts.length; i++) {
      const swapped = {
        ...last,
        accounts: last.accounts.map((a, j) => (j === i ? { ...a, address: stranger } : a)),
      } as Instruction;
      const bad = await verifyDrawTransaction(
        await build([legacyDraw[0], legacyDraw[1], swapped] as Instruction[]),
        legacyExpected,
      );
      expect(bad, `account ${i}`).toMatchObject({ ok: false });
    }
  });
});

describe("a compressed Card's Draw is checked by the same function", () => {
  const das = (name: string) =>
    JSON.parse(
      readFileSync(
        fileURLToPath(new URL(`../../../programs/kasor/tests/fixtures/cnft/${name}.json`, import.meta.url)),
        "utf8",
      ),
    ).result;
  let leafCard: CompressedCard;
  let cnftDraw: Instruction[];
  let cnftExpected: ExpectedDraw;

  const drawWith = async (over: Partial<CompressedCard> = {}) => {
    const [playerToken] = await findAssociatedTokenPda({
      owner: player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: USDC_MINT,
    });
    return getDrawCompressedInstructions({
      player: createNoopSigner(player),
      attestor: createNoopSigner(attestor),
      card: { ...leafCard, ...over },
      ccPolicy,
      usdcMint: USDC_MINT,
      playerToken,
      expectedLoanNumber: expected.expectedLoanNumber,
      termsVersion: expected.termsVersion,
      maxFee: expected.maxFee,
      minDeadline: expected.minDeadline,
      principal: expected.principal,
      quote,
      windowEnd: 1_800_100_000n,
    });
  };

  beforeAll(async () => {
    const read = readCompressedCard(das("das_get_asset"), das("das_get_asset_proof"), {
      depth: 20,
      canopyDepth: 14,
    });
    if (!read) throw new Error("the fixture's DAS answers do not read");
    leafCard = read;
    const { collection: _unused, ...rest } = expected;
    cnftExpected = { ...rest, card: leafCard.card, standard: STANDARD_COMPRESSED };
    cnftDraw = await drawWith();
  });

  it("accepts the draw_compressed the SDK builds, its proof's nodes after it, and refuses it as any other Draw", async () => {
    expect(await verifyDrawTransaction(await build(cnftDraw), cnftExpected)).toEqual({ ok: true });
    const { collection: _c, ...rest } = expected;
    for (const [other, name] of [
      [{ ...expected, card: leafCard.card }, "draw"],
      [{ ...rest, card: leafCard.card, standard: STANDARD_PNFT }, "draw_pnft"],
      [{ ...rest, card: leafCard.card, standard: STANDARD_LEGACY }, "draw_legacy"],
    ] as const) {
      expect(await verifyDrawTransaction(await build(cnftDraw), other as ExpectedDraw)).toMatchObject({
        ok: false,
        field: "instructions",
        detail: `the last instruction is not a ${name}`,
      });
    }
    expect(await verifyDrawTransaction(await build(draw), { ...cnftExpected, card })).toMatchObject({
      ok: false,
      field: "instructions",
      detail: "the last instruction is not a draw_compressed",
    });
  });

  it("refuses the draw_compressed when any one of its named accounts is swapped, each in turn", async () => {
    const last = cnftDraw[2] as Instruction & { accounts: { address: Address }[] };
    const named = last.accounts.length - leafCard.proof.length;
    for (let i = 0; i < named; i++) {
      const swapped = {
        ...last,
        accounts: last.accounts.map((a, j) => (j === i ? { ...a, address: stranger } : a)),
      } as Instruction;
      const bad = await verifyDrawTransaction(
        await build([cnftDraw[0], cnftDraw[1], swapped] as Instruction[]),
        cnftExpected,
      );
      expect(bad, `account ${i}`).toMatchObject({ ok: false });
    }
  });

  it("refuses a leaf that is not the Card's, or not at its nonce's index, and a Draw for another Card", async () => {
    for (const leaf of [
      { ...leafCard.leaf, nonce: 162n },
      { ...leafCard.leaf, index: leafCard.leaf.index + 1 },
    ]) {
      const bad = await verifyDrawTransaction(await build(await drawWith({ leaf })), cnftExpected);
      expect(bad, JSON.stringify({ nonce: String(leaf.nonce), index: leaf.index })).toMatchObject({
        ok: false,
        field: "accounts",
      });
    }
    expect(await verifyDrawTransaction(await build(cnftDraw), { ...cnftExpected, card })).toMatchObject({
      ok: false,
    });
  });

  it("refuses a proof node the message makes writable, and terms other than the ones shown", async () => {
    const last = cnftDraw[2] as Instruction & { accounts: { address: Address; role: AccountRole }[] };
    const writable = {
      ...last,
      accounts: last.accounts.map((a, j) =>
        j === last.accounts.length - 1 ? { ...a, role: AccountRole.WRITABLE } : a,
      ),
    } as Instruction;
    expect(
      await verifyDrawTransaction(
        await build([cnftDraw[0], cnftDraw[1], writable] as Instruction[]),
        cnftExpected,
      ),
    ).toMatchObject({ ok: false, field: "accounts" });
    expect(
      await verifyDrawTransaction(await build(cnftDraw), { ...cnftExpected, principal: 1n }),
    ).toMatchObject({ ok: false, field: "principal" });
    expect(
      await verifyDrawTransaction(await build(cnftDraw), {
        ...cnftExpected,
        quote: { ...cnftExpected.quote, destinationOwner: stranger },
      }),
    ).toMatchObject({ ok: false });
  });
});
