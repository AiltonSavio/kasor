import {
  FORFEITED_EVENT_DISCRIMINATOR,
  findLoanPda,
  getForfeitedEventDecoder,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  RECLAIMED_EVENT_DISCRIMINATOR,
  SETTLED_EVENT_DISCRIMINATOR,
} from "@card-margin/sdk";
import { type Address, getBase64Encoder, type Signature } from "@solana/kit";
import { rpc } from "./chain";
import { formatOwed, formatUsdc } from "./money";

/** How a Loan ended, read from the program's own event in the transaction that closed it. */
type LoanExitBase =
  | {
      kind: "settled";
      loanNumber: bigint;
      card: string;
      /** Who sent the Settle: the Player (their own give-up) or someone else (the Settle Bot after the Deadline). */
      caller: string;
      player: string;
      price: bigint;
      toPlayer: bigint;
      /** True when the Player's share went to their Claim account, to Collect. */
      toClaim: boolean;
    }
  | { kind: "reclaimed"; loanNumber: bigint; card: string; player: string; paid: bigint }
  /** The Grace Period passed: the Card went to our Treasury and the debt was cleared. */
  | {
      kind: "forfeited";
      loanNumber: bigint;
      card: string;
      player: string;
      principal: bigint;
      fee: bigint;
      /** USDC that was waiting in the Card's receipt account and moved to the Player's Claim account. */
      receiptSwept: bigint;
    };

/** How a Loan ended, plus the transaction that closed it when it came from the history. */
export type LoanExit = LoanExitBase & {
  /** The transaction that closed the Loan, from the history it was read from. */
  signature?: string;
};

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
          loanNumber: e.loanNumber,
          card: e.card,
          caller: e.caller,
          player: e.player,
          price: e.price,
          toPlayer: e.toPlayer,
          toClaim: e.toClaim,
        };
      }
      if (is(RECLAIMED_EVENT_DISCRIMINATOR as Uint8Array)) {
        const e = getReclaimedEventDecoder().decode(bytes);
        return { kind: "reclaimed", loanNumber: e.loanNumber, card: e.card, player: e.player, paid: e.paid };
      }
      if (is(FORFEITED_EVENT_DISCRIMINATOR as Uint8Array)) {
        const e = getForfeitedEventDecoder().decode(bytes);
        return {
          kind: "forfeited",
          loanNumber: e.loanNumber,
          card: e.card,
          player: e.player,
          principal: e.principal,
          fee: e.fee,
          receiptSwept: e.receiptSwept,
        };
      }
    } catch {
      // An event that does not decode is not one we can say anything about.
    }
  }
  return undefined;
}

/**
 * The newest exit in a history (newest transaction first, each as its logs) that belongs to `viewer`. A Card can come
 * back to a machine and be pulled, borrowed against and settled by someone else, so another Player's exit is never shown.
 */
export function exitForPlayer(
  history: readonly (readonly string[])[],
  viewer: string | undefined,
): LoanExit | undefined {
  if (!viewer) return undefined;
  for (const logs of history) {
    const exit = exitFromLogs(logs);
    if (exit?.player === viewer) return exit;
  }
  return undefined;
}

/** A closed Loan's ending in a Player's words; only what the confirmed event shows. */
export function exitMessage(exit: LoanExit | undefined, claimLeft?: bigint): string {
  if (!exit) return "This Loan is closed.";
  if (exit.kind === "reclaimed") {
    return exit.paid > 0n
      ? `You repaid ${formatOwed(exit.paid)} and have the Card back.`
      : "You took the Card back. Nothing was owed.";
  }
  if (exit.kind === "forfeited") {
    const owed = formatOwed(exit.principal + exit.fee);
    const waiting =
      exit.receiptSwept > 0n
        ? ` ${formatUsdc(exit.receiptSwept)} that was waiting for this Card ${claimLeft === 0n ? "was collected" : "is in Collect"}.`
        : "";
    return `The Loan was not repaid in time, so the Card became ours. Your debt of ${owed} is cleared: nothing more is owed and nothing is paid to you.${waiting}`;
  }
  const share = formatUsdc(exit.toPlayer);
  const paid = exit.toClaim
    ? claimLeft === 0n
      ? `was collected`
      : `is waiting in Collect`
    : `was paid to you`;
  if (exit.caller === exit.player) {
    return `You gave up the Card. It was sold for ${formatUsdc(exit.price)} and your share of ${share} ${paid}.`;
  }
  return `The Card was sold after its Deadline for ${formatUsdc(exit.price)}. Your share of ${share} ${paid}.`;
}

/**
 * The Claim account is one per Player: every share waiting for them, from every Card, sits in it, and one Collect takes all of it.
 * So a Card cannot tell its own share apart in the balance; it says its share from the event, and when the balance is larger than
 * that share it says what Collect will take in all. Once the balance is empty every Card's share has been collected.
 */
export function claimNote(exit: LoanExit | undefined, claimLeft: bigint | undefined): string | undefined {
  if (claimLeft === undefined || claimLeft === 0n) return undefined;
  const share =
    exit?.kind === "settled" && exit.toClaim
      ? exit.toPlayer
      : exit?.kind === "forfeited"
        ? exit.receiptSwept
        : 0n;
  if (share === 0n || claimLeft <= share) return undefined;
  return `Collect takes everything waiting for you, ${formatUsdc(claimLeft)} in all, including shares from your other Cards.`;
}

/** The line over a sale's split: who sold the Card. The figures are the split's, so the line names none. */
export function saleLead(exit: Extract<LoanExit, { kind: "settled" }>): string {
  return exit.caller === exit.player ? "You gave up the Card." : "The Card was sold after its Deadline.";
}

/** Where the Player's part of a sale went, as the split's last line names it. */
export function saleShareLabel(exit: Extract<LoanExit, { kind: "settled" }>, claimLeft?: bigint): string {
  if (!exit.toClaim) return "You received";
  return claimLeft === 0n ? "Collected" : "Waiting in Collect";
}

/** The closed Loan screen's heading for how it ended. */
export function exitTitle(exit: LoanExit | undefined): string {
  if (exit?.kind === "forfeited") return "The Card became ours";
  if (exit?.kind === "settled") return "Card sold";
  if (exit?.kind === "reclaimed") return "Card returned";
  return "No open Loan";
}

/**
 * How the Card's last Loan of `viewer` ended, from the newest exit event naming them as the Player; undefined when the
 * history cannot be read or holds none for them.
 */
export async function fetchLastExit(
  card: Address,
  viewer: string | undefined,
): Promise<LoanExit | undefined> {
  if (!viewer) return undefined;
  try {
    const [loanAddress] = await findLoanPda({ card });
    const history = await rpc
      .getSignaturesForAddress(loanAddress, { limit: 50, commitment: "confirmed" })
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
      const exit = exitForPlayer([tx?.meta?.logMessages ?? []], viewer);
      if (exit) return { ...exit, signature: entry.signature };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** The exit event of one confirmed transaction (a sale just sent from this screen), or undefined when it cannot be read. */
export async function fetchExitOf(signature: string): Promise<LoanExit | undefined> {
  try {
    const tx = await rpc
      .getTransaction(signature as Signature, {
        maxSupportedTransactionVersion: 0,
        encoding: "json",
        commitment: "confirmed",
      })
      .send();
    const exit = exitFromLogs(tx?.meta?.logMessages ?? []);
    return exit ? { ...exit, signature } : undefined;
  } catch {
    return undefined;
  }
}
