import {
  findLoanPda,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  RECLAIMED_EVENT_DISCRIMINATOR,
  SETTLED_EVENT_DISCRIMINATOR,
} from "@card-margin/sdk";
import { type Address, getBase64Encoder, type Signature } from "@solana/kit";
import { rpc } from "./chain";
import { formatUsdc } from "./money";

/** How a Loan ended, read from the program's own event in the transaction that closed it. */
export type LoanExit =
  | {
      kind: "settled";
      /** Who sent the Settle: the Player (their own give-up) or someone else (the Settle Bot after the Deadline). */
      caller: string;
      player: string;
      price: bigint;
      toPlayer: bigint;
      /** True when the Player's share went to their Claim account, to Collect. */
      toClaim: boolean;
    }
  | { kind: "reclaimed" };

/** The exit event in one transaction's logs, or undefined when it has none. */
export function exitFromLogs(logs: readonly string[]): LoanExit | undefined {
  for (const line of logs) {
    if (!line.startsWith("Program data: ")) continue;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(getBase64Encoder().encode(line.slice("Program data: ".length)));
    } catch {
      continue;
    }
    const is = (discriminator: Uint8Array) =>
      bytes.length >= discriminator.length && discriminator.every((b, i) => bytes[i] === b);
    try {
      if (is(SETTLED_EVENT_DISCRIMINATOR as Uint8Array)) {
        const e = getSettledEventDecoder().decode(bytes);
        return {
          kind: "settled",
          caller: e.caller,
          player: e.player,
          price: e.price,
          toPlayer: e.toPlayer,
          toClaim: e.toClaim,
        };
      }
      if (is(RECLAIMED_EVENT_DISCRIMINATOR as Uint8Array)) {
        getReclaimedEventDecoder().decode(bytes);
        return { kind: "reclaimed" };
      }
    } catch {
      // An event that does not decode is not one we can say anything about.
    }
  }
  return undefined;
}

/** What a closed Loan's Card screen says about its ending; only what the event shows. */
export function exitMessage(exit: LoanExit | undefined): string {
  if (exit?.kind !== "settled") return "This Loan is closed.";
  const share = formatUsdc(exit.toPlayer);
  const paid = exit.toClaim ? `is waiting in Collect` : `was paid to you`;
  if (exit.caller === exit.player) {
    return `You gave up the Card. It was sold for ${formatUsdc(exit.price)} and your share of ${share} ${paid}.`;
  }
  return `The Card was sold after its Deadline for ${formatUsdc(exit.price)}. Your share of ${share} ${paid}.`;
}

/**
 * How the Card's last Loan ended. A Loan address belongs to the Card, so its newest closing event is the one wanted;
 * undefined when the history cannot be read or holds none.
 */
export async function fetchLastExit(card: Address): Promise<LoanExit | undefined> {
  try {
    const [loanAddress] = await findLoanPda({ card });
    const history = await rpc
      .getSignaturesForAddress(loanAddress, { limit: 20, commitment: "confirmed" })
      .send();
    for (const entry of history) {
      if (entry.err) continue;
      const tx = await rpc
        .getTransaction(entry.signature as Signature, {
          maxSupportedTransactionVersion: 0,
          encoding: "json",
          commitment: "confirmed",
        })
        .send();
      const exit = exitFromLogs(tx?.meta?.logMessages ?? []);
      if (exit) return exit;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
