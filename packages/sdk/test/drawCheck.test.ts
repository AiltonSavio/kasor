import {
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
import { getSetComputeUnitPriceInstruction } from "@solana-program/compute-budget";
import {
  findAssociatedTokenPda,
  getApproveInstruction,
  getTransferInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type ExpectedDraw,
  findPoolTokenAddress,
  getDrawInstructions,
  getDrawPnftInstructions,
  STANDARD_PNFT,
  TERMS_VERSION,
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

/** The draw instruction with the account at `index` replaced. */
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
      // Signer accounts change the signer set; the rest are the accounts the page derives for itself.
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
    // the last two bytes of the draw data are the u16 index of the Ed25519 instruction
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
