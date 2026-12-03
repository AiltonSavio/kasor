import type { Address } from "@solana/kit";
import {
  AUTH_RULES_PROGRAM_ADDRESS,
  decodeNamedRuleSet,
  FOUNDATION_RULE_SET_ADDRESS,
  TOKEN_METADATA_PROGRAM_ADDRESS,
} from "./pnft";

/** A simulation's answer. `failedProgram` is the innermost program that failed: the cause, not its callers. */
export type RuleSetSimulation =
  | { ok: true }
  | { ok: false; error: string; programError?: string; failedProgram?: Address };

/** The innermost program that failed in a transaction's logs: the first `Program <id> failed` line. */
export function failedProgramFromLogs(logs: readonly string[]): Address | undefined {
  for (const line of logs) {
    const m = /^Program (\w{32,44}) failed/.exec(line);
    if (m?.[1]) return m[1] as Address;
  }
  return undefined;
}
type SimulationFailure = Extract<RuleSetSimulation, { ok: false }>;

/** The programs whose refusal of a transfer says something about the rule set passed to it. */
const RULE_SET_JUDGES: readonly Address[] = [TOKEN_METADATA_PROGRAM_ADDRESS, AUTH_RULES_PROGRAM_ADDRESS];

/** What choosing a rule set reads: the Card's Metadata as it stands now, and a simulation of a built transaction. */
export type RuleSetPort<T> = {
  readMetadata(card: Address): Promise<Uint8Array | null>;
  simulate(built: T): Promise<RuleSetSimulation>;
};

/**
 * `named`: the Metadata names it (or names none), built without simulating. The rest follow a Metadata whose shape could not
 * be placed. `guessed`: the network accepted this candidate. `failed-elsewhere`: the first candidate failed in a program
 * other than Token Metadata or Auth Rules, which says nothing about the rule set, so it is built with the first and the
 * failure shows as itself when sent. `cannot-be-moved`: Token Metadata or Auth Rules refused every candidate.
 * `could-not-check`: a simulation threw, so the network could not be asked. `no-metadata`: the Card has none; nothing is built.
 */
export type RuleSetChoice<T> =
  | { kind: "named"; ruleSet: Address | null; built: T }
  | { kind: "guessed"; ruleSet: Address | null; built: T }
  | { kind: "failed-elsewhere"; ruleSet: Address | null; built: T; failure: SimulationFailure }
  | { kind: "cannot-be-moved"; failures: { ruleSet: Address | null; failure: SimulationFailure }[] }
  | { kind: "could-not-check"; error: unknown }
  | { kind: "no-metadata" };

/**
 * Builds a pNFT exit with the rule set its Card's Metadata names now. When the Metadata's shape is one the lenient reader
 * cannot place, the Foundation's rule set and then none are each built and simulated, because Token Metadata decides and an
 * exit must not stop on a reader stricter than it.
 */
export async function chooseRuleSet<T>(
  card: Address,
  build: (ruleSet: Address | null) => Promise<T>,
  port: RuleSetPort<T>,
): Promise<RuleSetChoice<T>> {
  const metadata = await port.readMetadata(card);
  if (!metadata) return { kind: "no-metadata" };
  const named = decodeNamedRuleSet(metadata);
  if (named.kind !== "unknown") {
    const ruleSet = named.kind === "some" ? named.key : null;
    return { kind: "named", ruleSet, built: await build(ruleSet) };
  }
  const failures: { ruleSet: Address | null; failure: SimulationFailure }[] = [];
  let first: { ruleSet: Address | null; built: T } | undefined;
  for (const ruleSet of [FOUNDATION_RULE_SET_ADDRESS, null]) {
    const built = await build(ruleSet);
    first ??= { ruleSet, built };
    let result: RuleSetSimulation;
    try {
      result = await port.simulate(built);
    } catch (error) {
      return { kind: "could-not-check", error };
    }
    if (result.ok) return { kind: "guessed", ruleSet, built };
    if (!result.failedProgram || !RULE_SET_JUDGES.includes(result.failedProgram))
      return { kind: "failed-elsewhere", ...first, failure: result };
    failures.push({ ruleSet, failure: result });
  }
  return { kind: "cannot-be-moved", failures };
}
