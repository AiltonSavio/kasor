import {
  COLLECTOR_CRYPT_TREE,
  COLLECTOR_CRYPT_TREE_SHAPE,
  type DasCall,
  dasOverHttp,
  fetchCompressedCard,
  getDepositCardInstructionAsync,
  getDepositCompressedInstructions,
  getDepositLegacyInstructions,
  getDepositPnftInstructions,
} from "@kasor/sdk";
import { type Address, createNoopSigner, type Instruction } from "@solana/kit";
import { COLLECTION, RPC_URL } from "./config";
import type { CardStandard } from "./loans";

const UNSUPPORTED = "This Card cannot be borrowed against. You can still sell it back.";

export async function depositInstructions(input: {
  standard: CardStandard | "unsupported";
  player: Address;
  card: Address;
  ruleSet: Address | null;
  /** The DAS API, for a compressed Card's leaf and proof; the app's RPC by default. */
  das?: DasCall;
}): Promise<Instruction[]> {
  const player = createNoopSigner(input.player);
  if (input.standard === "core") {
    return [await getDepositCardInstructionAsync({ player, card: input.card, collection: COLLECTION })];
  }
  if (input.standard === "pnft") {
    return getDepositPnftInstructions({ player, card: input.card, ruleSet: input.ruleSet });
  }
  if (input.standard === "legacy") {
    return getDepositLegacyInstructions({ player, card: input.card });
  }
  if (input.standard === "compressed") {
    const card = await fetchCompressedCard({
      card: input.card,
      das: input.das ?? dasOverHttp(RPC_URL),
      treeShape: collectorCryptTreeShape,
    });
    if (!card) throw new Error("The Card could not be read just now. Wait a moment and read again.");
    return getDepositCompressedInstructions({ player, card });
  }
  throw new Error(UNSUPPORTED);
}

/** Only Collector Crypt's tree is deposited, so its known shape stands in for reading its account. */
export async function collectorCryptTreeShape(tree: Address) {
  if (tree !== COLLECTOR_CRYPT_TREE) throw new Error(`the tree ${tree} is not Collector Crypt's`);
  return COLLECTOR_CRYPT_TREE_SHAPE;
}
