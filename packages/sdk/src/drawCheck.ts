import {
  type Address,
  address,
  createNoopSigner,
  getBase64Decoder,
  getCompiledTransactionMessageDecoder,
  type ReadonlyUint8Array,
  type Transaction,
} from "@solana/kit";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  DRAW_DISCRIMINATOR,
  DRAW_PNFT_DISCRIMINATOR,
  getDrawInstructionAsync,
  getDrawInstructionDataDecoder,
  getDrawPnftInstructionAsync,
  getDrawPnftInstructionDataDecoder,
} from "./generated";
import { findPnftAddresses, type STANDARD_CORE, STANDARD_PNFT } from "./pnft";
import { findClaimTokenAddress, findPoolTokenAddress } from "./pool";

const COMPUTE_BUDGET_PROGRAM = address("ComputeBudget111111111111111111111111111111");
const ED25519_PROGRAM = address("Ed25519SigVerify111111111111111111111111111");
/** `ComputeBudgetInstruction::SetComputeUnitLimit`: one byte of discriminator and a u32. A unit price is 3. */
const SET_COMPUTE_UNIT_LIMIT = 2;

/**
 * What the Player was shown and the accounts the page derives itself; the Draw must say exactly this. The Card's standard
 * decides which instruction it must be: a Core Card (`standard` 0 or left out) is drawn with `draw` and its `collection`, a
 * pNFT (`standard` 1) with `draw_pnft`, whose Card-specific accounts are all derived from the mint.
 */
export type ExpectedDraw = ExpectedDrawCommon &
  (
    | { standard?: typeof STANDARD_CORE; collection: Address }
    | { standard: typeof STANDARD_PNFT; collection?: undefined }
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
  | "quote";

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

  if (instructions.length !== 3) return no("instructions", `${instructions.length} instructions, not 3`);
  const [budget, verification, draw] = instructions;
  if (!budget || !verification || !draw) return no("instructions", "an instruction is missing");
  for (const ix of instructions) {
    if (ix.programAddressIndex >= staticAccounts.length) {
      return no("instructions", "a program id was loaded from a lookup table");
    }
  }
  const programs = instructions.map((ix) => staticAccounts[ix.programAddressIndex] as Address);
  if (!sameList(programs, [COMPUTE_BUDGET_PROGRAM, ED25519_PROGRAM, CARD_MARGIN_PROGRAM_ADDRESS])) {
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
  if ((verification.accountIndices?.length ?? 0) !== 0) {
    return no("verification", "the Ed25519 instruction lists accounts");
  }

  const data = draw.data ?? new Uint8Array();
  const pnft = expected.standard === STANDARD_PNFT;
  if (!startsWith(data, pnft ? DRAW_PNFT_DISCRIMINATOR : DRAW_DISCRIMINATOR)) {
    return no("instructions", `the last instruction is not a ${pnft ? "draw_pnft" : "draw"}`);
  }
  let args: ReturnType<ReturnType<typeof getDrawInstructionDataDecoder>["decode"]>;
  try {
    args = (pnft ? getDrawPnftInstructionDataDecoder() : getDrawInstructionDataDecoder()).decode(data);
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
  let derived: { accounts: readonly { address: Address }[] };
  if (expected.standard === STANDARD_PNFT) {
    const a = await findPnftAddresses({ card: expected.card, player: expected.player });
    derived = await getDrawPnftInstructionAsync({
      ...common,
      metadata: a.metadata,
      custodyToken: a.custodyToken,
      custodyRecord: a.custodyRecord,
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
  return { ok: true };
}

const startsWith = (data: ReadonlyUint8Array, prefix: ReadonlyUint8Array) =>
  data.length >= prefix.length && prefix.every((b, i) => data[i] === b);
