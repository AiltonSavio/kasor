import {
  CARD_MARGIN_PROGRAM_ADDRESS,
  DRAW_DISCRIMINATOR,
  getDrawInstructionDataDecoder,
  TERMS_VERSION,
} from "@card-margin/sdk";
import {
  type Address,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type ReadonlyUint8Array,
} from "@solana/kit";
import { formatDeadline } from "./borrow";
import { fromBase64 } from "./chain";
import { formatUsdc } from "./money";

/** The terms version this app shows and asks the Attestor to sign. */
export const DRAW_TERMS_VERSION = TERMS_VERSION;

/** What the ticket showed before the Player pressed Long or Short; the Draw the wallet is asked to sign must say the same. */
export type ShownDraw = {
  /** The Player's wallet: the Draw's fee payer. */
  player: Address;
  termsVersion: number;
  /** The largest fee shown, in USDC base units. */
  maxFee: bigint;
  /** The earliest Deadline shown, in unix seconds. */
  minDeadline: bigint;
  principal: bigint;
  /** The Loan number read from the chain after the Deposit. */
  loanNumber: bigint;
};

export type DrawCheck =
  | { ok: true }
  | {
      ok: false;
      field:
        | "transaction"
        | "player"
        | "termsVersion"
        | "maxFee"
        | "minDeadline"
        | "principal"
        | "loanNumber";
      message: string;
    };

const stop = (field: Extract<DrawCheck, { ok: false }>["field"], message: string): DrawCheck => ({
  ok: false,
  field,
  message: `${message} Nothing was signed. Your Card is safe in its Custody; try again, or take it back.`,
});

const startsWith = (data: ReadonlyUint8Array, prefix: ReadonlyUint8Array) =>
  data.length >= prefix.length && prefix.every((b, i) => data[i] === b);

/**
 * Decodes the `draw` instruction of the transaction the Attestor returned and compares it, field by field, with what the
 * ticket showed. Run before the wallet is asked to sign: a difference stops the borrow with a message in a Player's words.
 */
export function checkDrawTransaction(transactionBase64: string, shown: ShownDraw): DrawCheck {
  let borrows: ReturnType<ReturnType<typeof getDrawInstructionDataDecoder>["decode"]>[];
  let feePayer: Address | undefined;
  try {
    const transaction = getTransactionDecoder().decode(fromBase64(transactionBase64));
    const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
    if (message.version !== 0) throw new Error("not a version 0 transaction");
    feePayer = message.staticAccounts[0];
    borrows = message.instructions
      .filter(
        (ix) =>
          message.staticAccounts[ix.programAddressIndex] === CARD_MARGIN_PROGRAM_ADDRESS &&
          ix.data !== undefined &&
          startsWith(ix.data, DRAW_DISCRIMINATOR),
      )
      .map((ix) => getDrawInstructionDataDecoder().decode(ix.data as ReadonlyUint8Array));
  } catch {
    return stop("transaction", "The loan the server prepared could not be read, so it was not trusted.");
  }
  const [signed] = borrows;
  if (borrows.length !== 1 || !signed) {
    return stop("transaction", "The loan the server prepared does not hold exactly one borrow.");
  }
  if (feePayer !== shown.player) {
    return stop("player", "The loan the server prepared names a different wallet than yours.");
  }
  if (signed.termsVersion !== shown.termsVersion) {
    return stop(
      "termsVersion",
      `The loan the server prepared is under terms version ${signed.termsVersion}, not the version ${shown.termsVersion} you were shown.`,
    );
  }
  if (signed.maxFee !== shown.maxFee) {
    return stop(
      "maxFee",
      `The loan the server prepared allows a fee of up to ${formatUsdc(signed.maxFee)}, not the ${formatUsdc(shown.maxFee)} you were shown.`,
    );
  }
  if (signed.minDeadline !== shown.minDeadline) {
    return stop(
      "minDeadline",
      `The loan the server prepared sets its earliest Deadline to ${formatDeadline(signed.minDeadline)}, not the ${formatDeadline(shown.minDeadline)} you were shown.`,
    );
  }
  if (signed.principal !== shown.principal) {
    return stop(
      "principal",
      `The loan the server prepared borrows ${formatUsdc(signed.principal)}, not the ${formatUsdc(shown.principal)} you chose.`,
    );
  }
  if (signed.expectedLoanNumber !== shown.loanNumber) {
    return stop("loanNumber", "The loan the server prepared is for a different deposit than yours.");
  }
  return { ok: true };
}
