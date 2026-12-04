import { type Address, address, type Instruction, type TransactionSigner } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import type { CardStandard } from "./cardStandard";
import {
  getConfirmDeliveryInstructionAsync,
  getConfirmDeliveryLegacyInstructionAsync,
  getConfirmDeliveryPnftInstructionAsync,
  getReleaseLateCardInstructionAsync,
  getReleaseLateLegacyInstructionAsync,
  getReleaseLatePnftInstructionAsync,
  type QuoteArgsArgs,
} from "./generated";
import { isCollectorCryptLegacyCard } from "./legacy";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  decodePnftMetadata,
  FOUNDATION_RULE_SET_ADDRESS,
  findPnftEditionAddress,
  findPnftMetadataAddress,
  findPnftTokenAddress,
  findTokenRecordAddress,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  TOKEN_STANDARD_PROGRAMMABLE_NFT,
} from "./pnft";

const CORE_PROGRAM = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

/**
 * Compute units each standard's confirmation asks for: the measured figure of the whole instruction (docs/compute-units.md)
 * with room for the PDA bump searches of other mints and splits.
 */
export const SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT: Record<CardStandard, number> = {
  core: 200_000,
  pnft: 400_000,
  legacy: 300_000,
};

/** A Card a split holds, as its confirmation and late release name it: a Core asset, or a mint and its rule set. */
export type SplitCard = { standard: CardStandard; address: Address; ruleSet: Address | null };

/** What a Card's own account and its Metadata say about which instruction can move it. */
export type CardAccounts = {
  owner: string;
  /** The Metadata account's data, for a Token-program mint; undefined when it does not exist. */
  metadata?: Uint8Array;
};

/**
 * The standard of a pulled Card, from its account's owner and, for a mint, its Metadata: a Core asset, a programmable NFT,
 * or a Collector Crypt Legacy NFT. `undefined` for anything no split instruction moves (a compressed NFT has no account).
 */
export function splitCardOf(card: Address, accounts: CardAccounts): SplitCard | undefined {
  if (accounts.owner === CORE_PROGRAM) return { standard: "core", address: card, ruleSet: null };
  if (accounts.owner !== TOKEN_PROGRAM || !accounts.metadata) return undefined;
  const metadata = decodePnftMetadata(accounts.metadata);
  if (metadata?.mint !== card) return undefined;
  if (metadata.tokenStandard === TOKEN_STANDARD_PROGRAMMABLE_NFT) {
    return { standard: "pnft", address: card, ruleSet: metadata.ruleSet };
  }
  if (isCollectorCryptLegacyCard(metadata)) {
    return { standard: "legacy", address: card, ruleSet: null };
  }
  return undefined;
}

/**
 * The addresses every pNFT and Legacy confirmation repeats beyond the split's payment: append them to the Pack Split lookup
 * table, or a value confirmation with a long Quote memo does not fit in a packet.
 */
export function getSplitHandoverTableAddresses(ccPolicy: Address): Address[] {
  return [
    TOKEN_METADATA_PROGRAM_ADDRESS,
    AUTH_RULES_PROGRAM_ADDRESS,
    FOUNDATION_RULE_SET_ADDRESS,
    address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
    address("11111111111111111111111111111111"),
    ccPolicy,
  ];
}

async function holding(owner: Address, mint: Address) {
  const token = await findPnftTokenAddress(owner, mint);
  return { token, record: await findTokenRecordAddress(mint, token) };
}

/**
 * The server's confirmation of a split's Card: compute budget, Collector Crypt's Ed25519 verification of the Quote when the
 * question is a value one, then the instruction for the Card's standard. The server signs and pays: it is the plain wallet
 * that pays for the winner's token account and TokenRecord.
 */
export async function getConfirmDeliveryInstructions(input: {
  server: TransactionSigner;
  split: Address;
  card: SplitCard;
  /** The Core collection, for a Core Card. */
  collection: Address;
  winner: Address;
  answer: number;
  /** A value question's Quote and its Ed25519 verification instruction. */
  quote?: { args: QuoteArgsArgs; verification: Instruction };
  deliverySignature: Uint8Array;
  reimbursePool: Address;
  ccPolicy: Address;
  usdcMint: Address;
}): Promise<Instruction[]> {
  const { card } = input;
  const instructions: Instruction[] = [
    getSetComputeUnitLimitInstruction({ units: SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT[card.standard] }),
  ];
  if (input.quote) instructions.push(input.quote.verification);
  const shared = {
    server: input.server,
    split: input.split,
    winner: input.winner,
    reimbursePool: input.reimbursePool,
    ccPolicy: input.ccPolicy,
    usdcMint: input.usdcMint,
    answer: input.answer,
    quote: input.quote?.args ?? null,
    ed25519IxIndex: input.quote ? instructions.length - 1 : 0,
    deliverySignature: input.deliverySignature,
  };
  if (card.standard === "core") {
    instructions.push(
      await getConfirmDeliveryInstructionAsync({
        ...shared,
        card: card.address,
        collection: input.collection,
      }),
    );
    return instructions;
  }
  const mint = card.address;
  const fromSplit = await holding(input.split, mint);
  const toWinner = await holding(input.winner, mint);
  const metadata = await findPnftMetadataAddress(mint);
  const edition = await findPnftEditionAddress(mint);
  instructions.push(
    card.standard === "pnft"
      ? await getConfirmDeliveryPnftInstructionAsync({
          ...shared,
          card: mint,
          metadata,
          edition,
          splitToken: fromSplit.token,
          splitRecord: fromSplit.record,
          winnerToken: toWinner.token,
          winnerRecord: toWinner.record,
          ruleSet: card.ruleSet ?? undefined,
        })
      : await getConfirmDeliveryLegacyInstructionAsync({
          ...shared,
          card: mint,
          metadata,
          edition,
          splitToken: fromSplit.token,
          winnerToken: toWinner.token,
        }),
  );
  return instructions;
}

/** A Card that reached a reimbursed split, sent to Kasor's Treasury. `payer` is a plain wallet that signs and pays. */
export async function getReleaseLateInstructions(input: {
  payer: TransactionSigner;
  split: Address;
  card: SplitCard;
  collection: Address;
  treasury: Address;
}): Promise<Instruction[]> {
  const { card, payer, split, treasury } = input;
  const budget = getSetComputeUnitLimitInstruction({
    units: SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT[card.standard],
  });
  if (card.standard === "core") {
    return [
      budget,
      await getReleaseLateCardInstructionAsync({
        payer,
        split,
        card: card.address,
        collection: input.collection,
        treasury,
      }),
    ];
  }
  const mint = card.address;
  const fromSplit = await holding(split, mint);
  const toTreasury = await holding(treasury, mint);
  const metadata = await findPnftMetadataAddress(mint);
  return [
    budget,
    card.standard === "pnft"
      ? await getReleaseLatePnftInstructionAsync({
          payer,
          split,
          card: mint,
          metadata,
          edition: await findPnftEditionAddress(mint),
          splitToken: fromSplit.token,
          splitRecord: fromSplit.record,
          treasury,
          treasuryToken: toTreasury.token,
          treasuryRecord: toTreasury.record,
          ruleSet: card.ruleSet ?? undefined,
        })
      : await getReleaseLateLegacyInstructionAsync({
          payer,
          split,
          card: mint,
          metadata,
          splitToken: fromSplit.token,
          treasury,
          treasuryToken: toTreasury.token,
        }),
  ];
}
