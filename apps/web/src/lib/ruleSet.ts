import { chooseRuleSet, type RuleSetPort } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { rpc, toBase64 } from "./chain";
import { chainReaders } from "./pnftCards";

/** What a Player reads when no way of moving the Card gets past the network's own check. */
export const CANNOT_BE_MOVED =
  "This Card cannot be moved by the network right now, so nothing was signed. Try again later.";

/** What a Player reads when the network could not be asked whether a transaction would work. */
export const COULD_NOT_CHECK =
  "We could not check this with the network right now, so nothing was signed. Try again in a moment.";

/** What a Player reads when a Card's details cannot be read from the network. */
export const DETAILS_UNREADABLE =
  "We could not read this Card's details from the Solana network. Try again in a moment.";

/** The innermost program that failed in a transaction's logs: the first `Program <id> failed` line. */
function failedProgram(logs: readonly string[]): Address | undefined {
  for (const line of logs) {
    const m = /^Program (\w{32,44}) failed/.exec(line);
    if (m?.[1]) return m[1] as Address;
  }
  return undefined;
}

/** The Card's Metadata read now, and the network asked to run an unsigned transaction. */
const chainPort: RuleSetPort<Uint8Array> = {
  readMetadata: async (card) => (await chainReaders.readMetadata([card]))[0] ?? null,
  async simulate(transaction) {
    const { value } = await rpc
      .simulateTransaction(toBase64(transaction) as never, {
        encoding: "base64",
        sigVerify: false,
        replaceRecentBlockhash: true,
      })
      .send();
    if (value.err === null) return { ok: true };
    return { ok: false, error: JSON.stringify(value.err), failedProgram: failedProgram(value.logs ?? []) };
  },
};

/**
 * A pNFT exit's unsigned transaction, built with the rule set `chooseRuleSet` finds for the Card's Metadata now, so the
 * Player still signs once. When none can be used, or the network cannot be asked, the Player reads why.
 */
export async function pnftExitBytes(
  card: Address,
  build: (ruleSet: Address | null) => Promise<Uint8Array>,
  port: RuleSetPort<Uint8Array> = chainPort,
): Promise<Uint8Array> {
  const choice = await chooseRuleSet(card, build, port);
  switch (choice.kind) {
    case "named":
    case "guessed":
    case "failed-elsewhere":
      return choice.built;
    case "cannot-be-moved":
      throw new Error(CANNOT_BE_MOVED);
    case "could-not-check":
      throw new Error(COULD_NOT_CHECK);
    case "no-metadata":
      throw new Error(DETAILS_UNREADABLE);
  }
}
