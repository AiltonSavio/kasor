import { AUTH_RULES_PROGRAM_ADDRESS, TOKEN_METADATA_PROGRAM_ADDRESS } from "@card-margin/sdk";
import type { Address } from "@solana/kit";
import { rpc, toBase64 } from "./chain";
import { ruleSetCandidates } from "./pnftCards";

/** What a Player reads when no way of moving the Card gets past the network's own check. */
export const CANNOT_BE_MOVED =
  "This Card cannot be moved by the network right now, so nothing was signed. Try again later.";

/** What a Player reads when the network could not be asked whether a transaction would work. */
export const COULD_NOT_CHECK =
  "We could not check this with the network right now, so nothing was signed. Try again in a moment.";

/** `accepted`: it would run. `rule-set-refused`: Token Metadata or Auth Rules refused it. `other`: it failed for any other reason. */
export type Simulated = "accepted" | "rule-set-refused" | "other";
type Simulate = (transaction: Uint8Array) => Promise<Simulated>;

/** The innermost program that failed in a transaction's logs: the first `Program <id> failed` line. */
function failedProgram(logs: readonly string[]): string | undefined {
  for (const line of logs) {
    const m = /^Program (\w{32,44}) failed/.exec(line);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

/** Asks the network to run this unsigned transaction and says who refused it, if it failed. */
const simulateOnChain: Simulate = async (transaction) => {
  const { value } = await rpc
    .simulateTransaction(toBase64(transaction) as never, {
      encoding: "base64",
      sigVerify: false,
      replaceRecentBlockhash: true,
    })
    .send();
  if (value.err === null) return "accepted";
  const program = failedProgram(value.logs ?? []);
  return program === TOKEN_METADATA_PROGRAM_ADDRESS || program === AUTH_RULES_PROGRAM_ADDRESS
    ? "rule-set-refused"
    : "other";
};

/**
 * Builds an exit's transaction for a pNFT with the rule set its Metadata names right now. When the Metadata names one, or
 * none, that is the answer. When its shape is one the app does not know, the Foundation's rule set is tried first and then
 * none, each simulated: only a refusal by Token Metadata or Auth Rules means "try the other", as it does for the Bot. The
 * first the network accepts is built, so the Player still signs once. A failure for any other reason (an expired offer, a
 * refusal by Collector Crypt) is not the rule set's: the Foundation's build goes on and the failure shows as itself.
 */
export async function buildForRuleSet(
  mint: Address,
  build: (ruleSet: Address | null) => Promise<Uint8Array>,
  deps: { candidates?: (mint: Address) => Promise<(Address | null)[]>; simulate?: Simulate } = {},
): Promise<Uint8Array> {
  const candidates = await (deps.candidates ?? ruleSetCandidates)(mint);
  const [first, ...others] = candidates;
  if (others.length === 0) return build(first ?? null);
  for (const ruleSet of candidates) {
    const transaction = await build(ruleSet);
    let verdict: Simulated;
    try {
      verdict = await (deps.simulate ?? simulateOnChain)(transaction);
    } catch {
      throw new Error(COULD_NOT_CHECK);
    }
    if (verdict === "accepted") return transaction;
    if (verdict === "other") return build(first ?? null);
  }
  throw new Error(CANNOT_BE_MOVED);
}
