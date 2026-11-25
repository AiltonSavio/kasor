import type { Address } from "@solana/kit";
import { rpc, toBase64 } from "./chain";
import { ruleSetCandidates } from "./pnftCards";

/** What a Player reads when no way of moving the Card gets past the network's own check. */
export const CANNOT_BE_MOVED =
  "This Card cannot be moved by the network right now, so nothing was signed. Try again later.";

type Simulate = (transaction: Uint8Array) => Promise<boolean>;

/** Whether the network would run this unsigned transaction without an error. */
const simulateOnChain: Simulate = async (transaction) => {
  const { value } = await rpc
    .simulateTransaction(toBase64(transaction) as never, {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
    })
    .send();
  return value.err === null;
};

/**
 * Builds an exit's transaction for a pNFT with the rule set its Metadata names right now. When the Metadata names one, or
 * none, that is the answer. When its shape is one the app does not know, the Foundation's rule set is tried first and then
 * none, each simulated, and the first that the network accepts is built: the Player still signs once, and Token Metadata
 * decides, as it does for the Bot.
 */
export async function buildForRuleSet(
  mint: Address,
  build: (ruleSet: Address | null) => Promise<Uint8Array>,
  deps: { candidates?: (mint: Address) => Promise<(Address | null)[]>; simulate?: Simulate } = {},
): Promise<Uint8Array> {
  const candidates = await (deps.candidates ?? ruleSetCandidates)(mint);
  const [only, ...others] = candidates;
  if (others.length === 0) return build(only ?? null);
  for (const ruleSet of candidates) {
    const transaction = await build(ruleSet);
    if (await (deps.simulate ?? simulateOnChain)(transaction)) return transaction;
  }
  throw new Error(CANNOT_BE_MOVED);
}
