import { AccountRole, type Address, type Instruction } from "@solana/kit";
import {
  BUBBLEGUM_PROGRAM_ADDRESS,
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_CONFIG,
  type CompressedCard,
  findTreeConfigAddress,
} from "./compressed";

/** The proof's nodes below the canopy, from the leaf up: every compressed instruction takes them last. */
export function withProof<T extends Instruction>(instruction: T, card: { proof: Address[] }): T {
  return {
    ...instruction,
    accounts: [
      ...(instruction.accounts ?? []),
      ...card.proof.map((node) => ({ address: node, role: AccountRole.READONLY })),
    ],
  };
}

export async function treeAccounts(card: CompressedCard) {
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
