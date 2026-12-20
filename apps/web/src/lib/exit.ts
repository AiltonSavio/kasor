import {
  FORFEITED_EVENT_DISCRIMINATOR,
  findLoanPda,
  getForfeitedEventDecoder,
  getLostCardForfeitedEventDecoder,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  kasorEventData,
  LOST_CARD_FORFEITED_EVENT_DISCRIMINATOR,
  RECLAIMED_EVENT_DISCRIMINATOR,
  SETTLED_EVENT_DISCRIMINATOR,
} from "@kasor/sdk";
import { type Address, type Signature, unwrapOption } from "@solana/kit";
import { rpc } from "./chain";
import { formatOwed, formatUsdc } from "./money";

type LoanExitBase =
  | {
      kind: "settled";
      loanNumber: bigint;
      card: string;
      caller: string;
      player: string;
      price: bigint;
      toPlayer: bigint;
      toClaim: boolean;
    }
  | { kind: "reclaimed"; loanNumber: bigint; card: string; player: string; paid: bigint }
  | {
      kind: "forfeited";
      loanNumber: bigint;
      card: string;
      player: string;
      principal: bigint;
      fee: bigint;
      receiptSwept: bigint;
    }
  | {
      /** The Loan of a compressed Card that left the Custody for good, closed with a forfeiture's books. */
      kind: "lost";
      loanNumber: bigint;
      card: string;
      player: string;
      principal: bigint;
      fee: bigint;
      receiptSwept: bigint;
      /** Who the tree showed holding the Card; null when it was burned. */
      ownerNow: string | null;
    };

export type LoanExit = LoanExitBase & {
  signature?: string;
};

export function exitFromLogs(logs: readonly string[]): LoanExit | undefined {
  for (const bytes of kasorEventData(logs)) {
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
      if (is(LOST_CARD_FORFEITED_EVENT_DISCRIMINATOR as Uint8Array)) {
        const e = getLostCardForfeitedEventDecoder().decode(bytes);
        return {
          kind: "lost",
          loanNumber: e.loanNumber,
          card: e.card,
          player: e.player,
          principal: e.principal,
          fee: e.fee,
          receiptSwept: e.receiptSwept,
          ownerNow: unwrapOption(e.ownerNow),
        };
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
    } catch {}
  }
  return undefined;
}

/** The newest exit of Card `card` in `history` (newest first) that was `viewer`'s own Loan. */
export function exitForPlayer(
  history: readonly (readonly string[])[],
  viewer: string | undefined,
  card: string,
): LoanExit | undefined {
  if (!viewer) return undefined;
  for (const logs of history) {
    const exit = exitFromLogs(logs);
    if (exit?.player === viewer && exit.card === card) return exit;
  }
  return undefined;
}

/** The exit a transaction read from the RPC records; none when it failed, as its logs then record nothing that happened. */
export function exitOfTransaction(
  tx: { meta: { err: unknown; logMessages?: readonly string[] | null } | null } | null,
): LoanExitBase | undefined {
  if (!tx?.meta || tx.meta.err !== null) return undefined;
  return exitFromLogs(tx.meta.logMessages ?? []);
}

export function exitMessage(exit: LoanExit | undefined, claimLeft?: bigint): string {
  if (!exit) return "This Loan is closed.";
  if (exit.kind === "reclaimed") {
    return exit.paid > 0n
      ? `You repaid ${formatOwed(exit.paid)} and have the Card back.`
      : "You took the Card back. Nothing was owed.";
  }
  const waiting =
    (exit.kind === "forfeited" || exit.kind === "lost") && exit.receiptSwept > 0n
      ? ` ${formatUsdc(exit.receiptSwept)} that was waiting for this Card ${claimLeft === 0n ? "was collected" : "is in Collect"}.`
      : "";
  if (exit.kind === "lost") {
    const closed = "This Card was moved, burned or locked for good while we held it, so the Loan was closed";
    return exit.principal === 0n
      ? `${closed} before you borrowed. Nothing is owed.${waiting}`
      : `${closed}. Your debt of ${formatOwed(exit.principal + exit.fee)} is cleared: nothing more is owed.${waiting}`;
  }
  if (exit.kind === "forfeited") {
    const owed = formatOwed(exit.principal + exit.fee);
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

export function claimNote(exit: LoanExit | undefined, claimLeft: bigint | undefined): string | undefined {
  if (claimLeft === undefined || claimLeft === 0n) return undefined;
  const share =
    exit?.kind === "settled" && exit.toClaim
      ? exit.toPlayer
      : exit?.kind === "forfeited" || exit?.kind === "lost"
        ? exit.receiptSwept
        : 0n;
  if (share === 0n || claimLeft <= share) return undefined;
  return `Collect takes everything waiting for you, ${formatUsdc(claimLeft)} in all, including shares from your other Cards.`;
}

export function saleHow(exit: Extract<LoanExit, { kind: "settled" }>): string {
  return exit.caller === exit.player ? "You gave up the Card" : "Sold at the Deadline";
}

export function saleShareLabel(exit: Extract<LoanExit, { kind: "settled" }>, claimLeft?: bigint): string {
  if (!exit.toClaim) return "Paid to you";
  return claimLeft === 0n ? "Collected" : "Waiting in Collect";
}

export function exitTitle(exit: LoanExit | undefined): string {
  if (exit?.kind === "forfeited") return "The Card became ours";
  if (exit?.kind === "lost") return "Card lost";
  if (exit?.kind === "settled") return "Card sold";
  if (exit?.kind === "reclaimed") return "Card returned";
  return "No open Loan";
}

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
    const ok = history.filter((entry) => !entry.err);
    const BATCH = 8;
    for (let i = 0; i < ok.length; i += BATCH) {
      const batch = ok.slice(i, i + BATCH);
      const txs = await Promise.all(
        batch.map((entry) =>
          rpc
            .getTransaction(entry.signature as Signature, {
              maxSupportedTransactionVersion: 0,
              encoding: "json",
              commitment: "confirmed",
            })
            .send(),
        ),
      );
      for (const [j, entry] of batch.entries()) {
        const exit = exitForPlayer([txs[j]?.meta?.logMessages ?? []], viewer, card);
        if (exit) return { ...exit, signature: entry.signature };
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function fetchExitOf(signature: string): Promise<LoanExit | undefined> {
  try {
    const tx = await rpc
      .getTransaction(signature as Signature, {
        maxSupportedTransactionVersion: 0,
        encoding: "json",
        commitment: "confirmed",
      })
      .send();
    const exit = exitOfTransaction(tx);
    return exit ? { ...exit, signature } : undefined;
  } catch {
    return undefined;
  }
}
