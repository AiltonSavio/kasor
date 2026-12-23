import { type AttemptOutcome, resolveAttempt, rpcAttemptChain } from "@kasor/sdk";
import {
  definitelyNotLanded,
  NotSent,
  rpc,
  sendAndConfirm,
  TransactionExpired,
  transactionSignature,
} from "../chain";
import { ON_CHAIN_FAILURE } from "../rpcRetry";

/** A seat was paid for and its result could not be read. The next press asks Solana about it before anything is signed. */
export class SeatUnsure extends Error {
  constructor(cause?: unknown) {
    super(
      "We could not confirm your seat yet. Try again in a moment: it checks with Solana first and never pays twice.",
      { cause },
    );
    this.name = "SeatUnsure";
  }
}

export const EARLIER_SEAT = "Your earlier payment for a seat went through. Nothing new was paid.";

/** The seat paid for before did go through: the Player is taken to it, and nothing new is paid. */
export class EarlierSeat extends Error {
  constructor(readonly split: string) {
    super(EARLIER_SEAT);
    this.name = "EarlierSeat";
  }
}

type Paid = { split: string; signature: string; lastValidBlockHeight: string; at: number };
/** A payment is settled in minutes. One older than a day says nothing about the press being made. */
const KEPT_MS = 86_400_000;
const KEY = (wallet: string) => `kasor:split-seat-unsure:${wallet}`;
/** Only what the browser's storage refused: another tab can settle the rest. */
const held = new Map<string, Paid>();

function remembered(wallet: string): Paid | undefined {
  let paid = held.get(wallet);
  try {
    const raw = localStorage.getItem(KEY(wallet));
    if (raw) paid = JSON.parse(raw) as Paid;
  } catch {}
  return paid && Date.now() - paid.at < KEPT_MS ? paid : undefined;
}

function remember(wallet: string, paid: Paid) {
  held.delete(wallet);
  try {
    localStorage.setItem(KEY(wallet), JSON.stringify(paid));
  } catch {
    held.set(wallet, paid);
  }
}

/** `split`: only when that is the Split the payment was for, as when the Player sees their seat in it. */
export function forgetSeat(wallet: string, split?: string) {
  if (split !== undefined && remembered(wallet)?.split !== split) return;
  held.delete(wallet);
  try {
    localStorage.removeItem(KEY(wallet));
  } catch {}
}

/** Only this payment: a newer one may have been remembered since. */
function forgetPayment(wallet: string, signature: string) {
  if (remembered(wallet)?.signature === signature) forgetSeat(wallet);
}

const outcomeOf = ({ signature, lastValidBlockHeight }: Paid): Promise<AttemptOutcome> =>
  resolveAttempt(
    { signature, lastValidBlockHeight: BigInt(lastValidBlockHeight) },
    rpcAttemptChain(rpc, "history"),
  );

/** Before a seat is signed: throws while an earlier payment may have landed, and names its Split once it has. */
export async function settleSeat(wallet: string): Promise<void> {
  const paid = remembered(wallet);
  if (!paid) return;
  const was = await outcomeOf(paid).catch((error: unknown) => {
    throw new SeatUnsure(error);
  });
  if (was.outcome === "unknown") throw new SeatUnsure();
  forgetPayment(wallet, paid.signature);
  if (was.outcome === "landed") throw new EarlierSeat(paid.split);
}

/** `settleSeat` as a Borrow follow-up's check, so a Loan is not drawn for a seat the Player already holds. */
export async function seatSettled<C>({ choice, player }: { choice: C; player: string }) {
  try {
    await settleSeat(player);
    return { ok: true as const, choice };
  } catch (error) {
    if (error instanceof EarlierSeat)
      return {
        ok: false as const,
        message: `${error.message} Nothing was borrowed. Your seat is in Your Cards.`,
      };
    if (error instanceof SeatUnsure) return { ok: false as const, message: error.message };
    throw error;
  }
}

/** The Split a Player is being taken to because an earlier payment landed: its page says so once. */
let arriving: string | undefined;

export function arriveAt({ split }: EarlierSeat): string {
  arriving = split;
  return split;
}

/** Whether the Player was just taken to this Split by `arriveAt`. */
export function arrivedAt(split: string): boolean {
  if (arriving !== split) return false;
  arriving = undefined;
  return true;
}

/** Sends a signed seat. It is remembered from before it is sent until its result is certain. */
export async function sendSeat(
  wallet: string,
  split: string,
  signed: Uint8Array,
  lastValidBlockHeight: bigint,
): Promise<string> {
  const signature = transactionSignature(signed);
  const paid = { split, signature, lastValidBlockHeight: String(lastValidBlockHeight), at: Date.now() };
  remember(wallet, paid);
  const settled = () => forgetPayment(wallet, signature);
  try {
    await sendAndConfirm(signed, lastValidBlockHeight);
  } catch (error) {
    if (error instanceof TransactionExpired) {
      // The network's recent list forgets a payment in minutes, so one that landed while the phone slept reads as expired.
      const was = await outcomeOf(paid).catch(() => undefined);
      if (was?.outcome !== "landed" && was?.outcome !== "not-landed") throw new SeatUnsure(error);
      settled();
      if (was.outcome === "not-landed") throw was.why === "refused" ? new Error(ON_CHAIN_FAILURE) : error;
      return signature;
    }
    if (!(error instanceof NotSent) && !definitelyNotLanded(error)) throw new SeatUnsure(error);
    settled();
    throw error;
  }
  settled();
  return signature;
}
