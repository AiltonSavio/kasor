import {
  type AccountRole,
  type Address,
  address,
  createNoopSigner,
  getBase64Decoder,
  getCompiledTransactionMessageDecoder,
  type Instruction,
  isWritableRole,
  type ReadonlyUint8Array,
  type Transaction,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  DRAW_DISCRIMINATOR,
  DRAW_LEGACY_DISCRIMINATOR,
  DRAW_PNFT_DISCRIMINATOR,
  getDrawInstructionAsync,
  getDrawInstructionDataDecoder,
  getDrawLegacyInstructionAsync,
  getDrawLegacyInstructionDataDecoder,
  getDrawPnftInstructionAsync,
  getDrawPnftInstructionDataDecoder,
  getJoinSplitInstructionAsync,
} from "./generated";
import { findLegacyAddresses, STANDARD_LEGACY } from "./legacy";
import { BUNDLE_COMPUTE_UNIT_LIMIT, getPmSwapInstructions, type PmMarket, type PmSide } from "./pmAmm";
import { findPnftAddresses, type STANDARD_CORE, STANDARD_PNFT } from "./pnft";
import { findClaimTokenAddress, findPoolTokenAddress } from "./pool";

const COMPUTE_BUDGET_PROGRAM = address("ComputeBudget111111111111111111111111111111");
const ED25519_PROGRAM = address("Ed25519SigVerify111111111111111111111111111");
/** `ComputeBudgetInstruction::SetComputeUnitLimit`: one byte of discriminator and a u32. A unit price is 3. */
const SET_COMPUTE_UNIT_LIMIT = 2;

/**
 * What the Player was shown and the accounts the page derives itself; the Draw must say exactly this. The Card's standard
 * decides which instruction it must be: a Core Card (`standard` 0 or left out) is drawn with `draw` and its `collection`, a
 * pNFT (`standard` 1) with `draw_pnft` and a legacy NFT (`standard` 2) with `draw_legacy`, whose Card-specific accounts are
 * all derived from the mint.
 */
export type ExpectedDraw = ExpectedDrawCommon &
  (
    | { standard?: typeof STANDARD_CORE; collection: Address }
    | { standard: typeof STANDARD_PNFT; collection?: undefined }
    | { standard: typeof STANDARD_LEGACY; collection?: undefined }
  );

type ExpectedDrawCommon = {
  /** The Player's wallet: fee payer and first signer. */
  player: Address;
  /** The Config's Attestor: the one other signer. */
  attestor: Address;
  card: Address;
  ccPolicy: Address;
  usdcMint: Address;
  principal: bigint;
  expectedLoanNumber: bigint;
  termsVersion: number;
  maxFee: bigint;
  minDeadline: bigint;
  /** The only lookup tables the transaction may use, with the addresses each holds. */
  lookupTables?: Record<Address, Address[]>;
  /** The end of the Buyback Window the Draw must carry: required, so a caller cannot leave it unchecked. */
  windowEnd: bigint;
  /** The Quote the Draw must carry, and the Ed25519 instruction's data (base64) that must be the Quote's own. Required. */
  quote: {
    price: bigint;
    expiresAt: bigint;
    quoteId: bigint;
    destinationOwner: Address;
    memo: string;
    ed25519Data: string;
  };
  /**
   * The bet the Loan pays for, when the Draw carries it: after `draw`, the Player's missing YES and NO token accounts are
   * created and the whole principal buys `side` of `market` for at least `minOutput`. Absent, the Draw is the three
   * instructions alone.
   */
  swap?: { market: PmMarket; side: PmSide; minOutput: bigint };
  /**
   * The Pack Split seat the Loan pays for (ticket 77), when the Draw carries it: after `draw`, one `join_split` takes `answer`
   * of `split` for the whole principal, from the Player's own USDC account. Never with `swap`.
   */
  split?: { split: Address; answer: number };
};

export type DrawCheckField =
  | "transaction"
  | "lookupTable"
  | "signers"
  | "instructions"
  | "computeBudget"
  | "verification"
  | "accounts"
  | "termsVersion"
  | "maxFee"
  | "minDeadline"
  | "principal"
  | "loanNumber"
  | "windowEnd"
  | "quote"
  | "swap"
  | "split";

export type DrawCheckResult = { ok: true } | { ok: false; field: DrawCheckField; detail: string };

const no = (field: DrawCheckField, detail: string): DrawCheckResult => ({ ok: false, field, detail });

/**
 * Every account an instruction's indices can point at: the static accounts, then the writable accounts loaded from each
 * lookup table in order, then the readonly ones. A table that was not given is an error, so nothing is resolved against
 * a table whose content is not known.
 */
function resolve(
  message: { staticAccounts: readonly Address[]; addressTableLookups?: readonly TableLookup[] },
  tables: Record<Address, Address[]>,
): Address[] {
  const loaded = (pick: "writableIndexes" | "readonlyIndexes") =>
    (message.addressTableLookups ?? []).flatMap((lookup) => {
      const addresses = tables[lookup.lookupTableAddress];
      if (!addresses) throw new Error(`the transaction uses lookup table ${lookup.lookupTableAddress}`);
      return lookup[pick].map((index) => {
        const found = addresses[index];
        if (!found) throw new Error(`lookup index ${index} is outside table ${lookup.lookupTableAddress}`);
        return found;
      });
    });
  return [...message.staticAccounts, ...loaded("writableIndexes"), ...loaded("readonlyIndexes")];
}

type TableLookup = {
  lookupTableAddress: Address;
  writableIndexes: readonly number[];
  readonlyIndexes: readonly number[];
};

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Checks, before anything is signed, that `transaction` is exactly a Draw and nothing else, the one the page itself would
 * build for these inputs:
 *   - three instructions, in order: compute budget `SetComputeUnitLimit` only, Ed25519 with no accounts, `draw`;
 *   - two required signatures, the Player first as fee payer and the Config's Attestor second;
 *   - no lookup table but the ones given, and every account of `draw` equal to the account `getDrawInstructionAsync`
 *     derives for the Card, the Player and the token accounts;
 *   - `draw`'s terms version, fee ceiling, earliest Deadline, principal and Loan number equal to what was shown.
 * The Attestor and the browser both call it, so a Draw one accepts is a Draw the other accepts.
 */
export async function verifyDrawTransaction(
  transaction: Transaction,
  expected: ExpectedDraw,
): Promise<DrawCheckResult> {
  let message: ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>["decode"]>;
  try {
    message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  } catch {
    return no("transaction", "the message could not be read");
  }
  if (message.version !== 0) return no("transaction", "not a version 0 transaction");

  let accounts: Address[];
  try {
    accounts = resolve(message, expected.lookupTables ?? {});
  } catch (error) {
    return no("lookupTable", error instanceof Error ? error.message : "a lookup table was not the given one");
  }

  const { header, staticAccounts, instructions } = message;
  if (header.numSignerAccounts !== 2)
    return no("signers", `${header.numSignerAccounts} required signatures, not 2`);
  if (staticAccounts[0] !== expected.player) return no("signers", "the fee payer is not the Player");
  if (staticAccounts[1] !== expected.attestor) return no("signers", "the second signer is not the Attestor");

  // A Draw is three instructions; with its bet, one swap follows, after at most two token accounts are created; with its
  // Pack Split seat, one join follows.
  const count = instructions.length;
  if (expected.swap && expected.split) return no("instructions", "a Draw pays for a bet or a seat, not both");
  if (expected.swap ? count < 4 || count > 6 : count !== (expected.split ? 4 : 3)) {
    const wanted = expected.swap ? "a Draw and its swap" : expected.split ? "a Draw and its seat" : "3";
    return no("instructions", `${count} instructions, not ${wanted}`);
  }
  const [budget, verification, draw, ...tail] = instructions;
  if (!budget || !verification || !draw) return no("instructions", "an instruction is missing");
  for (const ix of instructions) {
    if (ix.programAddressIndex >= staticAccounts.length) {
      return no("instructions", "a program id was loaded from a lookup table");
    }
  }
  const programs = instructions.map((ix) => staticAccounts[ix.programAddressIndex] as Address);
  if (
    !sameList(programs.slice(0, 3), [COMPUTE_BUDGET_PROGRAM, ED25519_PROGRAM, CARD_MARGIN_PROGRAM_ADDRESS])
  ) {
    return no("instructions", `the programs are ${programs.join(", ")}`);
  }

  const budgetData = budget.data ?? new Uint8Array();
  if (
    (budget.accountIndices?.length ?? 0) !== 0 ||
    budgetData.length !== 5 ||
    budgetData[0] !== SET_COMPUTE_UNIT_LIMIT
  ) {
    return no("computeBudget", "the compute budget instruction is not a plain unit limit");
  }
  const units = new DataView(budgetData.buffer, budgetData.byteOffset + 1, 4).getUint32(0, true);
  if ((expected.swap || expected.split) && units !== BUNDLE_COMPUTE_UNIT_LIMIT) {
    return no(
      "computeBudget",
      `a unit limit of ${units}, not the ${BUNDLE_COMPUTE_UNIT_LIMIT} a Draw with its bet asks for`,
    );
  }
  if ((verification.accountIndices?.length ?? 0) !== 0) {
    return no("verification", "the Ed25519 instruction lists accounts");
  }

  const data = draw.data ?? new Uint8Array();
  const kind =
    expected.standard === STANDARD_PNFT
      ? {
          name: "draw_pnft",
          discriminator: DRAW_PNFT_DISCRIMINATOR,
          decoder: getDrawPnftInstructionDataDecoder(),
        }
      : expected.standard === STANDARD_LEGACY
        ? {
            name: "draw_legacy",
            discriminator: DRAW_LEGACY_DISCRIMINATOR,
            decoder: getDrawLegacyInstructionDataDecoder(),
          }
        : { name: "draw", discriminator: DRAW_DISCRIMINATOR, decoder: getDrawInstructionDataDecoder() };
  if (!startsWith(data, kind.discriminator)) {
    return no("instructions", `the last instruction is not a ${kind.name}`);
  }
  let args: ReturnType<ReturnType<typeof getDrawInstructionDataDecoder>["decode"]>;
  try {
    args = kind.decoder.decode(data);
  } catch {
    return no("instructions", "the draw's data could not be read");
  }
  if (args.termsVersion !== expected.termsVersion) {
    return no("termsVersion", `terms version ${args.termsVersion}, shown ${expected.termsVersion}`);
  }
  if (args.maxFee !== expected.maxFee)
    return no("maxFee", `fee ceiling ${args.maxFee}, shown ${expected.maxFee}`);
  if (args.minDeadline !== expected.minDeadline) {
    return no("minDeadline", `earliest Deadline ${args.minDeadline}, shown ${expected.minDeadline}`);
  }
  if (args.principal !== expected.principal)
    return no("principal", `principal ${args.principal}, chose ${expected.principal}`);
  if (args.expectedLoanNumber !== expected.expectedLoanNumber) {
    return no(
      "loanNumber",
      `Loan number ${args.expectedLoanNumber}, expected ${expected.expectedLoanNumber}`,
    );
  }

  // `draw` reads its Quote verification from the instruction right before it (index 1), and from nowhere else.
  if (args.ed25519IxIndex !== 1)
    return no("verification", `draw reads its verification from instruction ${args.ed25519IxIndex}, not 1`);
  if (args.windowEnd !== expected.windowEnd) {
    return no("windowEnd", `window end ${args.windowEnd}, expected ${expected.windowEnd}`);
  }
  const q = expected.quote;
  const sameQuote =
    args.quote.price === q.price &&
    args.quote.expiresAt === q.expiresAt &&
    args.quote.quoteId === q.quoteId &&
    args.quote.destinationOwner === q.destinationOwner &&
    args.quote.memo === q.memo;
  if (!sameQuote) return no("quote", "the Quote in draw is not the one that was fetched");
  if (getBase64Decoder().decode(verification.data ?? new Uint8Array()) !== q.ed25519Data) {
    return no("verification", "the Ed25519 instruction is not the Quote's own");
  }

  // The accounts the page itself would name for this Card and Player: PDAs, token accounts, collection, policy.
  const [[playerToken], poolToken, claimToken] = await Promise.all([
    findAssociatedTokenPda({
      owner: expected.player,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
      mint: expected.usdcMint,
    }),
    findPoolTokenAddress(expected.usdcMint),
    findClaimTokenAddress(expected.player, expected.usdcMint),
  ]);
  const common = {
    player: createNoopSigner(expected.player),
    attestor: createNoopSigner(expected.attestor),
    card: expected.card,
    ccPolicy: expected.ccPolicy,
    usdcMint: expected.usdcMint,
    poolToken,
    playerToken,
    claimToken,
    expectedLoanNumber: expected.expectedLoanNumber,
    termsVersion: expected.termsVersion,
    maxFee: expected.maxFee,
    minDeadline: expected.minDeadline,
    principal: expected.principal,
    quote: {
      price: q.price,
      expiresAt: q.expiresAt,
      quoteId: q.quoteId,
      destinationOwner: q.destinationOwner,
      memo: q.memo,
    },
    windowEnd: expected.windowEnd,
    ed25519IxIndex: args.ed25519IxIndex,
  };
  let derived: { accounts: readonly { address: Address; role: AccountRole }[] };
  if (expected.standard === STANDARD_PNFT) {
    const a = await findPnftAddresses({ card: expected.card, player: expected.player });
    derived = await getDrawPnftInstructionAsync({
      ...common,
      metadata: a.metadata,
      custodyToken: a.custodyToken,
      custodyRecord: a.custodyRecord,
    });
  } else if (expected.standard === STANDARD_LEGACY) {
    const a = await findLegacyAddresses({ card: expected.card, player: expected.player });
    derived = await getDrawLegacyInstructionAsync({
      ...common,
      metadata: a.metadata,
      edition: a.edition,
      custodyToken: a.custodyToken,
    });
  } else {
    derived = await getDrawInstructionAsync({ ...common, collection: expected.collection });
  }
  const wanted = derived.accounts.map((meta) => meta.address);
  const actual = (draw.accountIndices ?? []).map((i) => accounts[i] as Address);
  if (!sameList(actual, wanted)) {
    const at = wanted.findIndex((a, i) => a !== actual[i]);
    return no(
      "accounts",
      `draw account ${at} is ${actual[at] ?? "missing"}, expected ${wanted[at] ?? "none"}`,
    );
  }
  let rest: Instruction[] = [];
  if (expected.swap) {
    const swap = await matchSwap(
      tail,
      staticAccounts,
      accounts,
      expected.player,
      expected.principal,
      expected.swap,
    );
    if (!swap) return no("swap", "the instructions after draw are not the swap the Player chose");
    rest = swap;
  }
  if (expected.split) {
    const join = await matchJoin(tail, staticAccounts, accounts, expected);
    if (!join) return no("split", "the instruction after draw is not the seat the Player chose");
    rest = [join];
  }
  return checkRoles(message, accounts, expected.player, [derived, ...rest]);
}

/**
 * Whether the message lets each account be written exactly when an instruction it was built from writes it: the fee payer and
 * the accounts the instructions mark writable, and nothing else. A program could otherwise be handed write access, or the
 * Attestor be made writable, by a transaction whose addresses and data are all as expected.
 */
function checkRoles(
  message: {
    header: {
      numSignerAccounts: number;
      numReadonlySignerAccounts: number;
      numReadonlyNonSignerAccounts: number;
    };
    staticAccounts: readonly Address[];
    addressTableLookups?: readonly TableLookup[];
  },
  accounts: readonly Address[],
  player: Address,
  built: readonly { accounts?: readonly { address: Address; role: AccountRole }[] }[],
): DrawCheckResult {
  const writes = new Set<Address>([player]);
  for (const ix of built)
    for (const meta of ix.accounts ?? []) if (isWritableRole(meta.role)) writes.add(meta.address);
  const { header, staticAccounts } = message;
  const statics = staticAccounts.length;
  const loadedWritable = (message.addressTableLookups ?? []).reduce(
    (n, l) => n + l.writableIndexes.length,
    0,
  );
  const writableAt = (i: number) =>
    i < header.numSignerAccounts
      ? i < header.numSignerAccounts - header.numReadonlySignerAccounts
      : i < statics
        ? i < statics - header.numReadonlyNonSignerAccounts
        : i < statics + loadedWritable;
  for (let i = 0; i < accounts.length; i++) {
    const at = accounts[i] as Address;
    if (writableAt(i) !== writes.has(at)) {
      return no(
        "accounts",
        `${at} is ${writableAt(i) ? "writable" : "read-only"} in the message, not as built`,
      );
    }
  }
  return { ok: true };
}

type CompiledInstruction = {
  programAddressIndex: number;
  accountIndices?: readonly number[];
  data?: ReadonlyUint8Array;
};

/**
 * The instructions after `draw` when they are, byte for byte, the ones `getPmSwapInstructions` builds for the expected bet with
 * the whole principal: one of the four ways of creating the Player's YES and NO token accounts, then the swap.
 */
async function matchSwap(
  tail: readonly CompiledInstruction[],
  staticAccounts: readonly Address[],
  accounts: readonly Address[],
  player: Address,
  principal: bigint,
  swap: NonNullable<ExpectedDrawCommon["swap"]>,
): Promise<Instruction[] | undefined> {
  const creates = tail.length - 1;
  const ways =
    creates === 0
      ? [{ yes: false, no: false }]
      : creates === 1
        ? [
            { yes: true, no: false },
            { yes: false, no: true },
          ]
        : [{ yes: true, no: true }];
  for (const create of ways) {
    const wanted = await getPmSwapInstructions({
      player,
      market: swap.market,
      side: swap.side,
      amountIn: principal,
      minOutput: swap.minOutput,
      create,
    });
    const same = wanted.every((ix, i) => {
      const got = tail[i];
      if (!got || staticAccounts[got.programAddressIndex] !== ix.programAddress) return false;
      const gotAccounts = (got.accountIndices ?? []).map((at) => accounts[at] as Address);
      return (
        sameList(
          gotAccounts,
          (ix.accounts ?? []).map((a) => a.address),
        ) && sameBytes(got.data ?? new Uint8Array(), ix.data ?? new Uint8Array())
      );
    });
    if (same) return wanted;
  }
  return undefined;
}

/**
 * The instruction after `draw` when it is, byte for byte, the `join_split` the SDK builds for the expected seat: the Player
 * takes `answer` of `split` for the whole principal from the Player's own USDC account.
 */
async function matchJoin(
  tail: readonly CompiledInstruction[],
  staticAccounts: readonly Address[],
  accounts: readonly Address[],
  expected: ExpectedDrawCommon,
): Promise<Instruction | undefined> {
  const seat = expected.split;
  const [got] = tail;
  if (!seat || !got || tail.length !== 1) return undefined;
  const ata = async (owner: Address) =>
    (
      await findAssociatedTokenPda({ owner, mint: expected.usdcMint, tokenProgram: TOKEN_PROGRAM_ADDRESS })
    )[0];
  const wanted = await getJoinSplitInstructionAsync({
    player: createNoopSigner(expected.player),
    split: seat.split,
    escrow: await ata(seat.split),
    playerToken: await ata(expected.player),
    usdcMint: expected.usdcMint,
    answer: seat.answer,
    price: expected.principal,
  });
  if (staticAccounts[got.programAddressIndex] !== wanted.programAddress) return undefined;
  const gotAccounts = (got.accountIndices ?? []).map((at) => accounts[at] as Address);
  const same =
    sameList(
      gotAccounts,
      wanted.accounts.map((a) => a.address),
    ) && sameBytes(got.data ?? new Uint8Array(), wanted.data);
  return same ? (wanted as Instruction) : undefined;
}

const sameBytes = (a: ReadonlyUint8Array, b: ReadonlyUint8Array) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

const startsWith = (data: ReadonlyUint8Array, prefix: ReadonlyUint8Array) =>
  data.length >= prefix.length && prefix.every((b, i) => data[i] === b);
