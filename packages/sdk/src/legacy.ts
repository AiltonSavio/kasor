import { AccountRole, type Address, address, type Instruction, type TransactionSigner } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { type CollectorCryptQuote, type CollectorCryptSettleQuote, getVerificationInstruction } from "./draw";
import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  findConfigPda,
  getDepositLegacyInstructionAsync,
  getDrawLegacyInstructionAsync,
  getForfeitLegacyInstructionAsync,
  getReclaimLegacyInstructionAsync,
  getSettleLegacyInstructionAsync,
} from "./generated";
import {
  COLLECTOR_CRYPT_PNFT_COLLECTION,
  findPnftEditionAddress,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  PNFT_SETTLE_MEMO_MAX_LEN,
  type PnftMetadata,
} from "./pnft";
import { findCardMarginPda, findClaimTokenAddress, findPoolTokenAddress } from "./pool";

const CC_BUYBACK_PROGRAM = address("CcBuyM7sDhedBGLZxivBvgZVdqzrQAG66KYHgnTTEpLF");

/** `Loan.standard` of a legacy Token Metadata NFT (token standard 0, an SPL Token mint with no TokenRecord). */
export const STANDARD_LEGACY = 2;
export const TOKEN_STANDARD_NON_FUNGIBLE = 0;

/**
 * Compute-unit limits for the legacy transactions: the measured use in the program's tests with mainnet's Token Metadata
 * and `cc_buyback` (Draw about 85,000; Reclaim about 88,000 undrawn and 119,000 drawn; Settle about 267,000; forfeiture
 * about 129,000), with room.
 */
export const LEGACY_DEPOSIT_COMPUTE_UNIT_LIMIT = 300_000;
export const LEGACY_DRAW_COMPUTE_UNIT_LIMIT = 200_000;
export const LEGACY_RECLAIM_COMPUTE_UNIT_LIMIT = 300_000;
export const LEGACY_SETTLE_COMPUTE_UNIT_LIMIT = 450_000;
export const LEGACY_FORFEIT_COMPUTE_UNIT_LIMIT = 300_000;

/**
 * Whether a decoded Metadata is a Card `deposit_legacy` accepts: token standard 0, no programmable configuration, no
 * collection details, in Collector Crypt's verified collection. The program also checks the mint and MasterEdition.
 */
export function isCollectorCryptLegacyCard(metadata: PnftMetadata | null): boolean {
  return (
    metadata !== null &&
    metadata.tokenStandard === TOKEN_STANDARD_NON_FUNGIBLE &&
    !metadata.hasProgrammableConfig &&
    !metadata.hasCollectionDetails &&
    metadata.collection?.verified === true &&
    metadata.collection.key === COLLECTOR_CRYPT_PNFT_COLLECTION
  );
}

/** Throws before anything is signed when the memo is one the program's legacy Draw or Settle would refuse. */
function assertLegacyMemo(memo: string): void {
  const length = new TextEncoder().encode(memo).length;
  if (length > PNFT_SETTLE_MEMO_MAX_LEN) {
    throw new Error(
      `the Quote's memo is ${length} bytes, over the ${PNFT_SETTLE_MEMO_MAX_LEN}-byte limit of a legacy Draw and Settle`,
    );
  }
}

/** Every address a legacy instruction derives from the mint and the Player. */
export async function findLegacyAddresses(input: { card: Address; player: Address }) {
  const { card, player } = input;
  const [custody] = await findCardMarginPda("custody", card);
  const [loan] = await findCardMarginPda("loan", card);
  return {
    loan,
    custody,
    metadata: await findPnftMetadataAddress(card),
    edition: await findPnftEditionAddress(card),
    custodyToken: await findPnftTokenAddress(custody, card),
    playerToken: await findPnftTokenAddress(player, card),
  };
}

/** `deposit_legacy`: the Player signs and pays for the Custody's token account and the Loan; the Card moves into Custody. */
export async function getDepositLegacyInstructions(input: {
  player: TransactionSigner;
  card: Address;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findLegacyAddresses({ card: input.card, player: input.player.address });
  const deposit = await getDepositLegacyInstructionAsync({
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    playerToken: a.playerToken,
    custodyToken: a.custodyToken,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? LEGACY_DEPOSIT_COMPUTE_UNIT_LIMIT }),
    deposit,
  ];
}

/** `draw_legacy`: as `getDrawPnftInstructions`, with the Card's MasterEdition in place of a TokenRecord. */
export async function getDrawLegacyInstructions(input: {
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
  assertLegacyMemo(quote.memo);
  const a = await findLegacyAddresses({ card: input.card, player: input.player.address });
  const draw = await getDrawLegacyInstructionAsync({
    player: input.player,
    attestor: input.attestor,
    card: input.card,
    metadata: a.metadata,
    edition: a.edition,
    custodyToken: a.custodyToken,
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
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? LEGACY_DRAW_COMPUTE_UNIT_LIMIT }),
    getVerificationInstruction(quote),
    draw,
  ];
}

/**
 * `reclaim_legacy`: the Player signs and repays (for a drawn Loan) and gets the Card back. `payer` is a plain wallet that
 * signs, pays for the Player's token account when it is new and receives the emptied Custody token account's rent; the
 * Player or anyone they bring. A Loan that was never drawn needs no USDC accounts and no Config.
 */
export async function getReclaimLegacyInstructions(input: {
  player: TransactionSigner;
  payer: TransactionSigner;
  card: Address;
  expectedLoanNumber: bigint;
  /** Set for a drawn Loan: the USDC mint, and the Player's USDC account that holds the debt. */
  repay?: { usdcMint: Address; playerUsdc: Address };
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findLegacyAddresses({ card: input.card, player: input.player.address });
  const common = {
    player: input.player,
    payer: input.payer,
    card: input.card,
    metadata: a.metadata,
    custodyToken: a.custodyToken,
    playerToken: a.playerToken,
    expectedLoanNumber: input.expectedLoanNumber,
  };
  let reclaim: Awaited<ReturnType<typeof getReclaimLegacyInstructionAsync>>;
  if (input.repay) {
    const [config] = await findConfigPda();
    reclaim = await getReclaimLegacyInstructionAsync({
      ...common,
      config,
      poolToken: await findPoolTokenAddress(input.repay.usdcMint),
      playerUsdc: input.repay.playerUsdc,
      usdcMint: input.repay.usdcMint,
    });
  } else {
    // The program's own address in the Config's slot means "not passed"; a transaction cannot carry it as writable.
    const instruction = await getReclaimLegacyInstructionAsync({
      ...common,
      config: CARD_MARGIN_PROGRAM_ADDRESS,
    });
    reclaim = {
      ...instruction,
      accounts: instruction.accounts.map((meta) =>
        meta.address === CARD_MARGIN_PROGRAM_ADDRESS ? { ...meta, role: AccountRole.READONLY } : meta,
      ),
    } as typeof instruction;
  }
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? LEGACY_RECLAIM_COMPUTE_UNIT_LIMIT }),
    reclaim,
  ];
}

/**
 * `settle_legacy`: compute budget, Collector Crypt's Ed25519 verification of the Quote, and the Settle, which makes the
 * three direct children Token Metadata `TransferV1`, SPL `CloseAccount` (to `rentDestination`, the key at bytes
 * 1676..1708 of the policy) and `authorize_and_pay`. `caller` signs; `payer` signs, pays for the receipt account and the
 * destination's token account and receives the receipt account's rent. `payer` must be the `caller` unless the caller is
 * the Loan's own Player. Over the packet limit without our lookup table (the pNFT one serves).
 */
export async function getSettleLegacyInstructions(input: {
  caller: TransactionSigner;
  payer: TransactionSigner;
  player: Address;
  card: Address;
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
  assertLegacyMemo(quote.memo);
  const a = await findLegacyAddresses({ card: input.card, player: input.player });
  const destinationOwner = address(quote.destinationOwner);
  const [receipt] = await findAssociatedTokenPda({
    owner: a.custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const settle = await getSettleLegacyInstructionAsync({
    caller: input.caller,
    payer: input.payer,
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    custodyToken: a.custodyToken,
    destinationOwner,
    destinationToken: await findPnftTokenAddress(destinationOwner, input.card),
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
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? LEGACY_SETTLE_COMPUTE_UNIT_LIMIT }),
    getVerificationInstruction(quote),
    settle,
  ];
}

/**
 * `forfeit_legacy`: anyone, from `forfeitStart` on. The Card goes to the Treasury's token account, created by the caller
 * when absent; the caller signs, pays for it and receives the Custody's emptied token account's rent.
 */
export async function getForfeitLegacyInstructions(input: {
  caller: TransactionSigner;
  player: Address;
  card: Address;
  treasury: Address;
  usdcMint: Address;
  expectedLoanNumber: bigint;
  computeUnitLimit?: number;
}): Promise<Instruction[]> {
  const a = await findLegacyAddresses({ card: input.card, player: input.player });
  const [receipt] = await findAssociatedTokenPda({
    owner: a.custody,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: input.usdcMint,
  });
  const forfeit = await getForfeitLegacyInstructionAsync({
    caller: input.caller,
    player: input.player,
    card: input.card,
    metadata: a.metadata,
    custodyToken: a.custodyToken,
    treasury: input.treasury,
    treasuryToken: await findPnftTokenAddress(input.treasury, input.card),
    receipt,
    claimToken: await findClaimTokenAddress(input.player, input.usdcMint),
    usdcMint: input.usdcMint,
    expectedLoanNumber: input.expectedLoanNumber,
  });
  return [
    getSetComputeUnitLimitInstruction({ units: input.computeUnitLimit ?? LEGACY_FORFEIT_COMPUTE_UNIT_LIMIT }),
    forfeit,
  ];
}
