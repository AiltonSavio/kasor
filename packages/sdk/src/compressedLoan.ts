import { AccountRole, type Address, address, type Instruction, type TransactionSigner } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import {
  ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
  BUBBLEGUM_PROGRAM_ADDRESS,
  COLLECTOR_CRYPT_CORE_COLLECTION,
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_CONFIG,
  type CompressedCard,
  findTreeConfigAddress,
  type LostCompressedCard,
  NOOP_PROGRAM_ADDRESS,
} from "./compressed";
import { type CollectorCryptQuote, type CollectorCryptSettleQuote, getVerificationInstruction } from "./draw";
import {
  findConfigPda,
  findPoolAuthorityPda,
  getDepositCompressedInstructionAsync,
  getDrawCompressedInstructionAsync,
  getForfeitCompressedInstructionAsync,
  getForfeitLostCompressedInstructionAsync,
  getReclaimCompressedInstructionAsync,
  getSettleCompressedInstructionAsync,
  KASOR_PROGRAM_ADDRESS,
  type SaleQuoteArgs,
} from "./generated";
import { SHARED_PACKET_MEMO_MAX_LEN } from "./memo";
import { findClaimTokenAddress, findKasorPda, findPoolTokenAddress } from "./pool";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "./tokenAccount";

const CC_BUYBACK_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");
const MEMO_PROGRAM = address("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

/**
 * Compute-unit limits for the compressed transactions: the measured use in the program's tests with devnet's Bubblegum,
 * account compression, tree and `cc_buyback` (Deposit about 175,000; Draw about 139,000; Reclaim about 183,000; Settle
 * about 260,000; forfeiture about 187,000; a lost Card's forfeiture about 106,000), with room.
 */
export const COMPRESSED_DEPOSIT_COMPUTE_UNIT_LIMIT = 250_000;
export const COMPRESSED_DRAW_COMPUTE_UNIT_LIMIT = 200_000;
export const COMPRESSED_RECLAIM_COMPUTE_UNIT_LIMIT = 250_000;
export const COMPRESSED_SETTLE_COMPUTE_UNIT_LIMIT = 400_000;
export const COMPRESSED_FORFEIT_COMPUTE_UNIT_LIMIT = 250_000;
export const COMPRESSED_FORFEIT_LOST_COMPUTE_UNIT_LIMIT = 150_000;

function assertCompressedMemo(memo: string): void {
  const length = new TextEncoder().encode(memo).length;
  if (length > SHARED_PACKET_MEMO_MAX_LEN) {
    throw new Error(
      `the Quote's memo is ${length} bytes, over the ${SHARED_PACKET_MEMO_MAX_LEN}-byte limit of a compressed Draw and Settle`,
    );
  }
}

/** A Quote as a compressed Draw or Settle passes it: the destination travels as an account, not in the arguments. */
function saleQuote(quote: CollectorCryptQuote): SaleQuoteArgs {
  return {
    price: BigInt(quote.price),
    expiresAt: BigInt(quote.expiresAt),
    quoteId: BigInt(quote.quoteId),
    memo: quote.memo,
  };
}

/** The proof's nodes below the canopy, from the leaf up: every compressed instruction takes them last. */
function withProof<T extends Instruction>(instruction: T, card: { proof: Address[] }): T {
  return {
    ...instruction,
    accounts: [
      ...(instruction.accounts ?? []),
      ...card.proof.map((node) => ({ address: node, role: AccountRole.READONLY })),
    ],
  };
}

async function treeAccounts(card: CompressedCard) {
  return {
    treeConfig:
      card.tree === COLLECTOR_CRYPT_TREE
        ? COLLECTOR_CRYPT_TREE_CONFIG
        : await findTreeConfigAddress(card.tree),
    merkleTree: card.tree,
    // Bubblegum's own address stands for a leaf in no collection.
    collection: card.collection ?? BUBBLEGUM_PROGRAM_ADDRESS,
  };
}

/**
 * `deposit_compressed`: the Player, who holds the leaf with no delegate, signs, pays Bubblegum's 6,000-lamport fee and the
 * Loan's rent; the leaf moves into the Custody. `card` is read just before (`fetchCompressedCard`).
 */
export async function getDepositCompressedInstructions(input: {
  player: TransactionSigner;
  card: CompressedCard;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { card } = input;
  const deposit = await getDepositCompressedInstructionAsync({
    player: input.player,
    card: card.card,
    ...(await treeAccounts(card)),
    leaf: card.leaf,
  });
  return [
    getSetComputeUnitLimitInstruction({
      units: input.computeUnitLimit ?? COMPRESSED_DEPOSIT_COMPUTE_UNIT_LIMIT,
    }),
    withProof(deposit, card),
  ];
}

/**
 * `draw_compressed`: as `getDrawLegacyInstructions`, with the leaf and its proof in place of the token accounts: the
 * program proves against the tree that the Custody holds the Card unencumbered before it lends. It names no Card account
 * (the Loan records it) and fits a packet alone, with a 100-byte memo: nothing can be bundled with it.
 */
export async function getDrawCompressedInstructions(input: {
  player: TransactionSigner;
  attestor: TransactionSigner;
  card: CompressedCard;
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
  const { quote, card } = input;
  assertCompressedMemo(quote.memo);
  const [loan] = await findKasorPda("loan", card.card);
  const [custody] = await findKasorPda("custody", card.card);
  const draw = await getDrawCompressedInstructionAsync({
    player: input.player,
    attestor: input.attestor,
    loan,
    custody,
    destinationOwner: address(quote.destinationOwner),
    merkleTree: card.tree,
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
    quote: saleQuote(quote),
    windowEnd: input.windowEnd,
    ed25519IxIndex: 1,
    leaf: card.leaf,
  });
  return [
    getSetComputeUnitLimitInstruction({
      units: input.computeUnitLimit ?? COMPRESSED_DRAW_COMPUTE_UNIT_LIMIT,
    }),
    getVerificationInstruction(quote),
    withProof(draw, card),
  ];
}

/**
 * `reclaim_compressed`: the Player signs and repays (for a drawn Loan) and gets the leaf back. `payer` is a plain wallet that
 * signs and pays Bubblegum's fee: the Player or anyone they bring. A Loan that was never drawn needs no USDC accounts.
 */
export async function getReclaimCompressedInstructions(input: {
  player: TransactionSigner;
  payer: TransactionSigner;
  card: CompressedCard;
  expectedLoanNumber: bigint;
  /** Set for a drawn Loan: the USDC mint, and the Player's USDC account that holds the debt. */
  repay?: { usdcMint: Address; playerUsdc: Address };
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { card } = input;
  const common = {
    player: input.player,
    payer: input.payer,
    card: card.card,
    leafDelegate: card.delegate,
    ...(await treeAccounts(card)),
    expectedLoanNumber: input.expectedLoanNumber,
    leaf: card.leaf,
  };
  let reclaim: Awaited<ReturnType<typeof getReclaimCompressedInstructionAsync>>;
  if (input.repay) {
    const [config] = await findConfigPda();
    reclaim = await getReclaimCompressedInstructionAsync({
      ...common,
      config,
      poolToken: await findPoolTokenAddress(input.repay.usdcMint),
      playerUsdc: input.repay.playerUsdc,
      usdcMint: input.repay.usdcMint,
    });
  } else {
    const instruction = await getReclaimCompressedInstructionAsync({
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
    getSetComputeUnitLimitInstruction({
      units: input.computeUnitLimit ?? COMPRESSED_RECLAIM_COMPUTE_UNIT_LIMIT,
    }),
    withProof(reclaim, card),
  ];
}

/**
 * `settle_compressed`: compute budget, Collector Crypt's Ed25519 verification of the Quote, and the Settle, in which the
 * Custody moves the leaf to the Quote's destination and sells it through `authorize_and_pay`. `caller` signs and pays
 * Bubblegum's fee and the receipt account. The Player's share goes to `playerDestination` (a USDC account of the Player)
 * when the Player settles, and to the Player's Claim account when anyone else does.
 */
export async function getSettleCompressedInstructions(input: {
  caller: TransactionSigner;
  player: Address;
  card: CompressedCard;
  ccPolicy: Address;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  /** Required when the caller is the Loan's Player: a USDC account of the Player. Ignored otherwise. */
  playerDestination?: Address;
  quote: CollectorCryptSettleQuote;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { quote, card } = input;
  assertCompressedMemo(quote.memo);
  const byPlayer = input.caller.address === input.player;
  if (byPlayer && !input.playerDestination)
    throw new Error("a Player's own Settle needs the USDC account their share goes to");
  const [custody] = await findKasorPda("custody", card.card);
  const [receipt] = await findAssociatedTokenPda({
    owner: custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const settle = await getSettleCompressedInstructionAsync({
    caller: input.caller,
    player: input.player,
    card: card.card,
    destinationOwner: address(quote.destinationOwner),
    leafDelegate: card.delegate,
    receipt,
    poolToken: await findPoolTokenAddress(input.usdcMint),
    payout:
      byPlayer && input.playerDestination
        ? input.playerDestination
        : await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    ccPolicy: input.ccPolicy,
    treasuryToken: address(quote.treasury),
    quoteMarker: address(quote.quoteMarker),
    rentVault: address(quote.rentVault),
    ccProgram: CC_BUYBACK_PROGRAM,
    ...(await treeAccounts(card)),
    expectedLoanNumber: input.expectedLoanNumber,
    quote: saleQuote(quote),
    leaf: card.leaf,
  });
  return [
    getSetComputeUnitLimitInstruction({
      units: input.computeUnitLimit ?? COMPRESSED_SETTLE_COMPUTE_UNIT_LIMIT,
    }),
    getVerificationInstruction(quote),
    withProof(settle, card),
  ];
}

/** `forfeit_compressed`: anyone, from `forfeitStart` on. The caller signs and pays Bubblegum's fee; the leaf goes to the Treasury. */
export async function getForfeitCompressedInstructions(input: {
  caller: TransactionSigner;
  player: Address;
  card: CompressedCard;
  treasury: Address;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { card } = input;
  const [custody] = await findKasorPda("custody", card.card);
  const [receipt] = await findAssociatedTokenPda({
    owner: custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const forfeit = await getForfeitCompressedInstructionAsync({
    caller: input.caller,
    player: input.player,
    card: card.card,
    leafDelegate: card.delegate,
    treasury: input.treasury,
    receipt,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    ...(await treeAccounts(card)),
    expectedLoanNumber: input.expectedLoanNumber,
    leaf: card.leaf,
  });
  return [
    getSetComputeUnitLimitInstruction({
      units: input.computeUnitLimit ?? COMPRESSED_FORFEIT_COMPUTE_UNIT_LIMIT,
    }),
    withProof(forfeit, card),
  ];
}

/**
 * Closes the Loan of a compressed Card the Custody can never move again (`fetchLostCompressedCard`), anyone calling: a
 * Drawn Loan once a Forfeit would open, with a Forfeit's books and no Card for the Treasury; a Loan never drawn at once.
 */
export async function getForfeitLostCompressedInstructions(input: {
  caller: TransactionSigner;
  player: Address;
  lost: LostCompressedCard;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const { lost } = input;
  const [custody] = await findKasorPda("custody", lost.card);
  const [loan] = await findKasorPda("loan", lost.card);
  const [receipt] = await findAssociatedTokenPda({
    owner: custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const forfeit = await getForfeitLostCompressedInstructionAsync({
    caller: input.caller,
    loan,
    player: input.player,
    custody,
    receipt,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    merkleTree: lost.tree,
    expectedLoanNumber: input.expectedLoanNumber,
    root: lost.root,
    nonce: lost.nonce,
    leafNow: lost.leafNow,
  });
  return [
    getSetComputeUnitLimitInstruction({
      units: input.computeUnitLimit ?? COMPRESSED_FORFEIT_LOST_COMPUTE_UNIT_LIMIT,
    }),
    withProof(forfeit, lost),
  ];
}

/**
 * The addresses of our lookup table for compressed transactions: Collector Crypt's table's entries for the cluster, ours,
 * Bubblegum's programs, Collector Crypt's tree, its config and the collection, and the destinations Collector Crypt's
 * Quotes name for compressed Cards (each saves 31 bytes on a Draw and a Settle, which need them).
 */
export async function getCompressedLookupTableAddresses(input: {
  /** The entries of Collector Crypt's lookup table for this cluster (12 on devnet). */
  collectorCryptEntries: Address[];
  usdcMint: Address;
  rentVault: Address;
  /** The policy's allow-listed destinations a compressed Quote may name. */
  destinations: Address[];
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
    MEMO_PROGRAM,
    BUBBLEGUM_PROGRAM_ADDRESS,
    ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
    NOOP_PROGRAM_ADDRESS,
    COLLECTOR_CRYPT_TREE,
    COLLECTOR_CRYPT_TREE_CONFIG,
    COLLECTOR_CRYPT_CORE_COLLECTION,
    ...input.destinations,
  ];
  const unique: Address[] = [];
  for (const entry of [...input.collectorCryptEntries, ...ours]) {
    if (!unique.includes(entry)) unique.push(entry);
  }
  return unique;
}
