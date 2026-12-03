import {
  FORFEITED_EVENT_DISCRIMINATOR,
  findLoanPda,
  getForfeitedEventDecoder,
  getReclaimedEventDecoder,
  getSettledEventDecoder,
  RECLAIMED_EVENT_DISCRIMINATOR,
  SETTLED_EVENT_DISCRIMINATOR,
} from "@kasor/sdk";
import { type Address, getBase64Encoder, type Signature } from "@solana/kit";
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
    };

export type LoanExit = LoanExitBase & {
  signature?: string;
};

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
    } catch {}
  }
  return undefined;
}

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

export function saleHow(exit: Extract<LoanExit, { kind: "settled" }>): string {
  return exit.caller === exit.player ? "You gave up the Card" : "Sold at the Deadline";
}

export function saleShareLabel(exit: Extract<LoanExit, { kind: "settled" }>, claimLeft?: bigint): string {
  if (!exit.toClaim) return "Paid to you";
  return claimLeft === 0n ? "Collected" : "Waiting in Collect";
}

export function exitTitle(exit: LoanExit | undefined): string {
  if (exit?.kind === "forfeited") return "The Card became ours";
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
