import { AUTH_RULES_PROGRAM_ADDRESS, TOKEN_METADATA_PROGRAM_ADDRESS } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { rpc, toBase64 } from "./chain";
import { ruleSetCandidates } from "./pnftCards";

export const CANNOT_BE_MOVED =
  "This Card cannot be moved by the network right now, so nothing was signed. Try again later.";

export const COULD_NOT_CHECK =
  "We could not check this with the network right now, so nothing was signed. Try again in a moment.";

export type Simulated = "accepted" | "rule-set-refused" | "other";
type Simulate = (transaction: Uint8Array) => Promise<Simulated>;

function failedProgram(logs: readonly string[]): string | undefined {
  for (const line of logs) {
    const m = /^Program (\w{32,44}) failed/.exec(line);
    if (m?.[1]) return m[1];
  }
  return undefined;
}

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
