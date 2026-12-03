import { chooseRuleSet, failedProgramFromLogs, type RuleSetPort } from "@kasor/sdk";
import type { Address } from "@solana/kit";
import { rpc, toBase64 } from "./chain";
import { chainReaders } from "./pnftCards";

export const CANNOT_BE_MOVED =
  "This Card cannot be moved by the network right now, so nothing was signed. Try again later.";

export const COULD_NOT_CHECK =
  "We could not check this with the network right now, so nothing was signed. Try again in a moment.";

export const DETAILS_UNREADABLE =
  "We could not read this Card's details from the Solana network. Try again in a moment.";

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
    return {
      ok: false,
      error: JSON.stringify(value.err),
      failedProgram: failedProgramFromLogs(value.logs ?? []),
    };
  },
};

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
