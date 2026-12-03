import {
  getDepositCardInstructionAsync,
  getDepositLegacyInstructions,
  getDepositPnftInstructions,
} from "@kasor/sdk";
import { type Address, createNoopSigner, type Instruction } from "@solana/kit";
import { COLLECTION } from "./config";
import type { CardStandard } from "./loans";

const UNSUPPORTED = "This Card cannot be borrowed against. You can still sell it back.";

export async function depositInstructions(input: {
  standard: CardStandard | "unsupported";
  player: Address;
  card: Address;
  ruleSet: Address | null;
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
  throw new Error(UNSUPPORTED);
}
