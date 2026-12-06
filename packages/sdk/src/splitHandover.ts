import { AccountRole, type Address, address, type Instruction, type TransactionSigner } from "@solana/kit";
import { getSetComputeUnitLimitInstruction } from "@solana-program/compute-budget";
import {
  decodePnftMetadata,
  FOUNDATION_RULE_SET_ADDRESS,
  findPnftMetadataAddress,
  isCollectorCryptLegacyCard,
  TOKEN_METADATA_PROGRAM_ADDRESS,
  TOKEN_STANDARD_PROGRAMMABLE_NFT,
} from "./cardMetadata";
import type { CardStandard } from "./cardStandard";
import {
  ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
  BUBBLEGUM_PROGRAM_ADDRESS,
  COLLECTOR_CRYPT_CORE_COLLECTION,
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_CONFIG,
  type CompressedCard,
  findTreeConfigAddress,
  isCompressedCard,
  NOOP_PROGRAM_ADDRESS,
} from "./compressed";
import {
  getConfirmDeliveryCompressedInstructionAsync,
  getConfirmDeliveryInstructionAsync,
  getConfirmDeliveryLegacyInstructionAsync,
  getConfirmDeliveryPnftInstructionAsync,
  getReleaseLateCardInstructionAsync,
  getReleaseLateCompressedInstructionAsync,
  getReleaseLateLegacyInstructionAsync,
  getReleaseLatePnftInstructionAsync,
  type QuoteArgsArgs,
} from "./generated";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  findPnftEditionAddress,
  findPnftTokenAddress,
  findTokenRecordAddress,
} from "./pnft";

const CORE_PROGRAM = "CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d";
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

/** What a split can hand over: the three standards a Loan takes, and a compressed Card. */
export type SplitStandard = CardStandard | "compressed";

/**
 * Compute units each standard's confirmation asks for: the measured figure of the whole instruction (docs/compute-units.md)
 * with room for the PDA bump searches of other mints and splits.
 */
export const SPLIT_HANDOVER_COMPUTE_UNIT_LIMIT: Record<SplitStandard, number> = {
  core: 200_000,
  pnft: 400_000,
  legacy: 300_000,
  compressed: 300_000,
};

/**
 * A Card a split holds, as its confirmation and late release name it: a Core asset, a mint and its rule set, or a compressed
 * Card's address (its leaf and proof are read when it moves).
 */
export type SplitCard = { standard: SplitStandard; address: Address; ruleSet: Address | null };

const withProof = (instruction: Instruction, proof: Address[]): Instruction => ({
  ...instruction,
  accounts: [
    ...(instruction.accounts ?? []),
    ...proof.map((a) => ({ address: a, role: AccountRole.READONLY })),
  ],
});

const compressedOf = (card: SplitCard, compressed: CompressedCard | undefined) => {
  if (!compressed || compressed.card !== card.address) {
    throw new Error(`a compressed Card's move needs its leaf and proof, read now: ${card.address}`);
  }
  return compressed;
};

const SYSTEM_PROGRAM = "11111111111111111111111111111111";

/** What a Card's own account, its Metadata and the DAS API say about which instruction can move it. */
export type CardAccounts = {
  /** The owner of the account at the Card's address; undefined when there is none. */
  owner: string | undefined;
  /** The Metadata account's data, for a Token-program mint; undefined when it does not exist. */
  metadata?: Uint8Array;
  /** The DAS API's `getAsset` answer, read when the address holds no account or only lamports. */
  asset?: unknown;
};

/**
 * The standard of a pulled Card, from its account's owner and, for a mint, its Metadata: a Core asset, a programmable NFT,
 * or a Collector Crypt Legacy NFT. A compressed Card has no account (someone may have sent its address lamports), so the
 * DAS API names it. `undefined` for anything no split instruction moves.
 */
export function splitCardOf(card: Address, accounts: CardAccounts): SplitCard | undefined {
  if (accounts.owner === CORE_PROGRAM) return { standard: "core", address: card, ruleSet: null };
  if (accounts.owner === undefined || accounts.owner === SYSTEM_PROGRAM) {
    return isCompressedCard(card, accounts.asset)
      ? { standard: "compressed", address: card, ruleSet: null }
      : undefined;
  }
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
 * The addresses every pNFT, Legacy and compressed confirmation repeats beyond the split's payment: append them to the Pack
 * Split lookup table, or a value confirmation with a long Quote memo does not fit in a packet.
 */
export function getSplitHandoverTableAddresses(ccPolicy: Address): Address[] {
  return [
    TOKEN_METADATA_PROGRAM_ADDRESS,
    AUTH_RULES_PROGRAM_ADDRESS,
    FOUNDATION_RULE_SET_ADDRESS,
    address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
    address(SYSTEM_PROGRAM),
    ccPolicy,
    BUBBLEGUM_PROGRAM_ADDRESS,
    ACCOUNT_COMPRESSION_PROGRAM_ADDRESS,
    NOOP_PROGRAM_ADDRESS,
    COLLECTOR_CRYPT_TREE,
    COLLECTOR_CRYPT_TREE_CONFIG,
    COLLECTOR_CRYPT_CORE_COLLECTION,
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
  /** A compressed Card's leaf and proof, read just before (`readCompressedCard`). */
  compressed?: CompressedCard;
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
  if (card.standard === "compressed") {
    const { tree, leaf, proof } = compressedOf(card, input.compressed);
    const confirm = await getConfirmDeliveryCompressedInstructionAsync({
      ...shared,
      treeConfig: await findTreeConfigAddress(tree),
      merkleTree: tree,
      leaf,
    });
    instructions.push(withProof(confirm, proof));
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
  /** A compressed Card's leaf and proof, read just before (`readCompressedCard`). */
  compressed?: CompressedCard;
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
  if (card.standard === "compressed") {
    const { tree, leaf, proof, delegate, collection } = compressedOf(card, input.compressed);
    const release = await getReleaseLateCompressedInstructionAsync({
      payer,
      split,
      leafDelegate: delegate,
      treasury,
      treeConfig: await findTreeConfigAddress(tree),
      merkleTree: tree,
      collection: collection ?? BUBBLEGUM_PROGRAM_ADDRESS,
      leaf,
    });
    return [budget, withProof(release, proof)];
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
