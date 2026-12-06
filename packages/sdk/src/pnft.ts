import {
  AccountRole,
  type Address,
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Instruction,
  type TransactionSigner,
} from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { findPnftMetadataAddress, TOKEN_METADATA_PROGRAM_ADDRESS } from "./cardMetadata";
import { type CollectorCryptQuote, type CollectorCryptSettleQuote, getVerificationInstruction } from "./draw";
import {
  findConfigPda,
  findPoolAuthorityPda,
  getDepositPnftInstructionAsync,
  getDrawPnftInstructionAsync,
  getForfeitPnftInstructionAsync,
  getReclaimPnftInstructionAsync,
  getSettlePnftInstructionAsync,
  KASOR_PROGRAM_ADDRESS,
} from "./generated";
import { findClaimTokenAddress, findKasorPda, findPoolTokenAddress } from "./pool";

export const AUTH_RULES_PROGRAM_ADDRESS = address("auth9SigNpDKz4sJJ1DfCTuZrZNSAgh9sFD3rboVmgg");
const CC_BUYBACK_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");

/**
 * Compute-unit limits for the pNFT transactions: the measured use in the tests with the real Token Metadata, Auth Rules and
 * `cc_buyback` binaries of both clusters (Deposit about 260,000; Draw about 92,000; Reclaim about 262,000; Settle about
 * 397,000; forfeiture about 267,000), with room. A pNFT transfer alone costs 74,000 to 114,000.
 */
export const PNFT_DEPOSIT_COMPUTE_UNIT_LIMIT = 400_000;
export const PNFT_DRAW_COMPUTE_UNIT_LIMIT = 200_000;
export const PNFT_RECLAIM_COMPUTE_UNIT_LIMIT = 400_000;
export const PNFT_SETTLE_COMPUTE_UNIT_LIMIT = 600_000;
export const PNFT_FORFEIT_COMPUTE_UNIT_LIMIT = 400_000;

/** The longest Quote memo, in bytes, that `settle_pnft` accepts; the program's `PNFT_SETTLE_MEMO_MAX_LEN`. */
export const PNFT_SETTLE_MEMO_MAX_LEN = 100;

function assertPnftSettleMemo(memo: string): void {
  const length = new TextEncoder().encode(memo).length;
  if (length > PNFT_SETTLE_MEMO_MAX_LEN) {
    throw new Error(
      `the Quote's memo is ${length} bytes, over the ${PNFT_SETTLE_MEMO_MAX_LEN}-byte limit of a pNFT Settle: the Card could not be sold`,
    );
  }
}

type Seeds = Parameters<typeof getProgramDerivedAddress>[0]["seeds"];

async function pda(programAddress: Address, seeds: Seeds): Promise<Address> {
  const [found] = await getProgramDerivedAddress({ programAddress, seeds });
  return found;
}

const encode = (a: Address) => getAddressEncoder().encode(a);

export function findPnftEditionAddress(mint: Address): Promise<Address> {
  return pda(TOKEN_METADATA_PROGRAM_ADDRESS, [
    "metadata",
    encode(TOKEN_METADATA_PROGRAM_ADDRESS),
    encode(mint),
    "edition",
  ]);
}

/** The TokenRecord of a pNFT's token account. */
export function findTokenRecordAddress(mint: Address, token: Address): Promise<Address> {
  return pda(TOKEN_METADATA_PROGRAM_ADDRESS, [
    "metadata",
    encode(TOKEN_METADATA_PROGRAM_ADDRESS),
    encode(mint),
    "token_record",
    encode(token),
  ]);
}

/** The associated token account of `owner` for a pNFT mint (classic SPL Token). */
export async function findPnftTokenAddress(owner: Address, mint: Address): Promise<Address> {
  const [token] = await findAssociatedTokenPda({ owner, tokenProgram: TOKEN_PROGRAM_ADDRESS, mint });
  return token;
}

/** A holder's token account and its TokenRecord. */
async function holding(owner: Address, mint: Address) {
  const token = await findPnftTokenAddress(owner, mint);
  return { token, record: await findTokenRecordAddress(mint, token) };
}

/** Every address a pNFT instruction derives from the mint and the Player. */
export async function findPnftAddresses(input: { card: Address; player: Address }) {
  const { card, player } = input;
  const [custody] = await findKasorPda("custody", card);
  const [loan] = await findKasorPda("loan", card);
  const custodyHolding = await holding(custody, card);
  const playerHolding = await holding(player, card);
  return {
    loan,
    custody,
    metadata: await findPnftMetadataAddress(card),
    edition: await findPnftEditionAddress(card),
    custodyToken: custodyHolding.token,
    custodyRecord: custodyHolding.record,
    playerToken: playerHolding.token,
    playerRecord: playerHolding.record,
  };
}

/** Where `cc_buyback`'s policy keeps the account that receives the rent of a closed token account. */
export const POLICY_RENT_DESTINATION_OFFSET = 1_676;
export const POLICY_LENGTH = 1_932;

/** The rent destination in a `cc_buyback` policy account's data; `settle_pnft` closes the emptied token account to it. */
export function policyRentDestination(policyData: Uint8Array): Address {
  if (policyData.length !== POLICY_LENGTH) throw new Error("not a cc_buyback policy account: wrong length");
  return getAddressDecoder().decode(
    policyData.subarray(POLICY_RENT_DESTINATION_OFFSET, POLICY_RENT_DESTINATION_OFFSET + 32),
  );
}

/**
 * `deposit_pnft`: the Player signs, pays for the transfer and the Loan, and the pNFT moves into the Custody. `ruleSet` is
 * the rule set the pNFT's Metadata names right now (`null` when it names none); the program refuses any other account.
 */
export async function getDepositPnftInstructions(input: {
  player: TransactionSigner;
  card: Address;
  ruleSet: Address | null;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findPnftAddresses({ card: input.card, player: input.player.address });
  const deposit = await getDepositPnftInstructionAsync({
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    playerToken: a.playerToken,
    playerRecord: a.playerRecord,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    ruleSet: input.ruleSet ?? undefined,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_DEPOSIT_COMPUTE_UNIT_LIMIT }),
    deposit,
  ];
}

/** `draw_pnft`: as `getDrawInstructions`, with the pNFT's Metadata and the Custody's token account instead of a collection. */
export async function getDrawPnftInstructions(input: {
  player: TransactionSigner;
  attestor: TransactionSigner;
  card: Address;
  ccPolicy: Address;
  usdcMint: Address;
  playerToken: Address;
  expectedLoanNumber: bigint;
  termsVersion: number;
  maxFee: bigint;
  minDeadline: bigint;
  principal: bigint;
  quote: CollectorCryptQuote;
  windowEnd: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  if (input.termsVersion === undefined || input.maxFee === undefined || input.minDeadline === undefined) {
    throw new Error(
      "termsVersion, maxFee and minDeadline are required: the Player must have accepted the terms",
    );
  }
  const { quote } = input;
  assertPnftSettleMemo(quote.memo);
  const a = await findPnftAddresses({ card: input.card, player: input.player.address });
  const draw = await getDrawPnftInstructionAsync({
    player: input.player,
    attestor: input.attestor,
    card: input.card,
    metadata: a.metadata,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    ccPolicy: input.ccPolicy,
    usdcMint: input.usdcMint,
    poolToken: await findPoolTokenAddress(input.usdcMint),
    playerToken: input.playerToken,
    claimToken: await findClaimTokenAddress(input.player.address, input.usdcMint),
    expectedLoanNumber: input.expectedLoanNumber,
    termsVersion: input.termsVersion,
    maxFee: input.maxFee,
    minDeadline: input.minDeadline,
    principal: input.principal,
    quote: {
      price: BigInt(quote.price),
      expiresAt: BigInt(quote.expiresAt),
      quoteId: BigInt(quote.quoteId),
      destinationOwner: address(quote.destinationOwner),
      memo: quote.memo,
    },
    windowEnd: input.windowEnd,
    ed25519IxIndex: 1,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_DRAW_COMPUTE_UNIT_LIMIT }),
    getVerificationInstruction(quote),
    draw,
  ];
}

/**
 * `reclaim_pnft`: the Player signs and repays (for a drawn Loan) and gets the pNFT back. `payer` is a plain wallet that
 * signs, pays for the Player's new TokenRecord and receives the Custody's TokenRecord and the emptied token account's
 * rent; the Player or anyone they bring. A Loan that was never drawn needs no USDC accounts and no Config.
 */
export async function getReclaimPnftInstructions(input: {
  player: TransactionSigner;
  payer: TransactionSigner;
  card: Address;
  ruleSet: Address | null;
  expectedLoanNumber: bigint;
  /** Set for a drawn Loan: the USDC mint, and the Player's USDC account that holds the debt. */
  repay?: { usdcMint: Address; playerUsdc: Address };
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findPnftAddresses({ card: input.card, player: input.player.address });
  const common = {
    player: input.player,
    payer: input.payer,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    playerToken: a.playerToken,
    playerRecord: a.playerRecord,
    ruleSet: input.ruleSet ?? undefined,
    expectedLoanNumber: input.expectedLoanNumber,
  };
  let reclaim: Awaited<ReturnType<typeof getReclaimPnftInstructionAsync>>;
  if (input.repay) {
    const [config] = await findConfigPda();
    reclaim = await getReclaimPnftInstructionAsync({
      ...common,
      config,
      poolToken: await findPoolTokenAddress(input.repay.usdcMint),
      playerUsdc: input.repay.playerUsdc,
      usdcMint: input.repay.usdcMint,
    });
  } else {
    const instruction = await getReclaimPnftInstructionAsync({
      ...common,
      config: KASOR_PROGRAM_ADDRESS,
    });
    reclaim = {
      ...instruction,
      accounts: instruction.accounts.map((meta) =>
        meta.address === KASOR_PROGRAM_ADDRESS ? { ...meta, role: AccountRole.READONLY } : meta,
      ),
    } as typeof instruction;
  }
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_RECLAIM_COMPUTE_UNIT_LIMIT }),
    reclaim,
  ];
}

/**
 * `settle_pnft`: compute budget, Collector Crypt's Ed25519 verification of the Quote, and the Settle, which makes the three
 * direct children `TransferV1`, SPL `CloseAccount` (to `rentDestination`, the key at bytes 1676..1708 of the policy) and
 * `authorize_and_pay`. `caller` signs; `payer` signs, pays for the receipt account, the destination's token account and
 * TokenRecord, and receives what closes (the receipt account's rent, the Custody's TokenRecord). `payer` must be the
 * `caller` unless the caller is the Loan's own Player. The Quote's memo is at most `PNFT_SETTLE_MEMO_MAX_LEN` bytes: a
 * longer one throws here, before anything is signed.
 */
export async function getSettlePnftInstructions(input: {
  caller: TransactionSigner;
  payer: TransactionSigner;
  player: Address;
  card: Address;
  ruleSet: Address | null;
  ccPolicy: Address;
  /** `policyRentDestination` of the policy account's current data. */
  rentDestination: Address;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  /** Required when the caller is the Loan's Player: a USDC account of the Player. Ignored otherwise. */
  playerDestination?: Address;
  quote: CollectorCryptSettleQuote;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { quote } = input;
  assertPnftSettleMemo(quote.memo);
  const a = await findPnftAddresses({ card: input.card, player: input.player });
  const destinationOwner = address(quote.destinationOwner);
  const destination = await holding(destinationOwner, input.card);
  const [receipt] = await findAssociatedTokenPda({
    owner: a.custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const settle = await getSettlePnftInstructionAsync({
    caller: input.caller,
    payer: input.payer,
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    destinationOwner,
    destinationToken: destination.token,
    destinationRecord: destination.record,
    ruleSet: input.ruleSet ?? undefined,
    rentDestination: input.rentDestination,
    receipt,
    poolToken: await findPoolTokenAddress(input.usdcMint),
    playerDestination: input.caller.address === input.player ? input.playerDestination : undefined,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    ccPolicy: input.ccPolicy,
    treasuryToken: address(quote.treasury),
    quoteMarker: address(quote.quoteMarker),
    rentVault: address(quote.rentVault),
    ccProgram: CC_BUYBACK_PROGRAM,
    expectedLoanNumber: input.expectedLoanNumber,
    quote: {
      price: BigInt(quote.price),
      expiresAt: BigInt(quote.expiresAt),
      quoteId: BigInt(quote.quoteId),
      destinationOwner,
      memo: quote.memo,
    },
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_SETTLE_COMPUTE_UNIT_LIMIT }),
    getVerificationInstruction(quote),
    settle,
  ];
}

/**
 * `forfeit_pnft`: anyone, from `forfeitStart` on. The pNFT goes to the Treasury's token account, created by the caller when
 * absent; the caller signs, pays for it and receives the Custody's emptied token account and TokenRecord. A stranger needs
 * some SOL up front to forfeit.
 */
export async function getForfeitPnftInstructions(input: {
  caller: TransactionSigner;
  player: Address;
  card: Address;
  treasury: Address;
  ruleSet: Address | null;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findPnftAddresses({ card: input.card, player: input.player });
  const treasury = await holding(input.treasury, input.card);
  const [receipt] = await findAssociatedTokenPda({
    owner: a.custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const forfeit = await getForfeitPnftInstructionAsync({
    caller: input.caller,
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    custodyToken: a.custodyToken,
    custodyRecord: a.custodyRecord,
    treasury: input.treasury,
    treasuryToken: treasury.token,
    treasuryRecord: treasury.record,
    ruleSet: input.ruleSet ?? undefined,
    receipt,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    expectedLoanNumber: input.expectedLoanNumber,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? PNFT_FORFEIT_COMPUTE_UNIT_LIMIT }),
    forfeit,
  ];
}

/**
 * The addresses of our own lookup table for the pNFT transactions: Collector Crypt's table's entries for the cluster (their
 * table has a live authority, so we keep a copy instead of loading theirs) plus ours. Create it with
 * `getCreateLookupTableInstructions`; a Loan stores no table address, so it can be rebuilt at any time.
 */
export async function getPnftLookupTableAddresses(input: {
  /** The entries of Collector Crypt's lookup table for this cluster (12 on devnet). */
  collectorCryptEntries: Address[];
  usdcMint: Address;
  rentVault: Address;
  programAddress?: Address;
}): Promise<Address[]> {
  const programAddress = input.programAddress ?? KASOR_PROGRAM_ADDRESS;
  const [[config], [poolAuthority]] = await Promise.all([
    findConfigPda({ programAddress }),
    findPoolAuthorityPda({ programAddress }),
  ]);
  const ours: Address[] = [
    programAddress,
    config,
    poolAuthority,
    await findPoolTokenAddress(input.usdcMint, programAddress),
    input.rentVault,
    address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr"),
  ];
  const unique: Address[] = [];
  for (const entry of [...input.collectorCryptEntries, ...ours]) {
    if (!unique.includes(entry)) unique.push(entry);
  }
  return unique;
}
