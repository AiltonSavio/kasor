import { type Attempt, type AttemptOutcome, resolveAttempt, rpcAttemptChain } from "@kasor/sdk";
import {
  definitelyNotLanded,
  NotSent,
  rpc,
  sendAndConfirm,
  TransactionExpired,
  transactionSignature,
} from "../chain";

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

/** The seat paid for before did go through: the Player is taken to it, and nothing new is paid. */
export class EarlierSeat extends Error {
  constructor(readonly split: string) {
    super("Your earlier payment went through. Nothing new was paid.");
    this.name = "EarlierSeat";
  }
}

type Paid = { split: string; signature: string; lastValidBlockHeight: string };
const KEY = (wallet: string) => `kasor:split-seat-unsure:${wallet}`;
/** Beside the session's storage, which a browser may refuse. */
const held = new Map<string, Paid>();

function remembered(wallet: string): Paid | undefined {
  try {
    const raw = sessionStorage.getItem(KEY(wallet));
    if (raw) return JSON.parse(raw) as Paid;
  } catch {}
  return held.get(wallet);
}

function remember(wallet: string, paid: Paid) {
  held.set(wallet, paid);
  try {
    sessionStorage.setItem(KEY(wallet), JSON.stringify(paid));
  } catch {}
}

/** `split`: only when that is the Split the payment was for, as when the Player sees their seat in it. */
export function forgetSeat(wallet: string, split?: string) {
  if (split !== undefined && remembered(wallet)?.split !== split) return;
  held.delete(wallet);
  try {
    sessionStorage.removeItem(KEY(wallet));
  } catch {}
}

/** Before a seat is signed: throws while an earlier payment may have landed, and names its Split once it has. */
export async function settleSeat(wallet: string): Promise<void> {
  const paid = remembered(wallet);
  if (!paid) return;
  const attempt: Attempt = {
    signature: paid.signature,
    lastValidBlockHeight: BigInt(paid.lastValidBlockHeight),
  };
  let was: AttemptOutcome;
  try {
    was = await resolveAttempt(attempt, rpcAttemptChain(rpc, "history"));
  } catch (error) {
    throw new SeatUnsure(error);
  }
  if (was.outcome === "unknown") throw new SeatUnsure();
  forgetSeat(wallet);
  if (was.outcome === "landed") throw new EarlierSeat(paid.split);
}

/** Sends a signed seat, and remembers it when its result cannot be read. */
export async function sendSeat(
  wallet: string,
  split: string,
  signed: Uint8Array,
  lastValidBlockHeight: bigint,
): Promise<string> {
  try {
    return await sendAndConfirm(signed, lastValidBlockHeight);
  } catch (error) {
    if (error instanceof NotSent || error instanceof TransactionExpired || definitelyNotLanded(error))
      throw error;
    remember(wallet, {
      split,
      signature: transactionSignature(signed),
      lastValidBlockHeight: String(lastValidBlockHeight),
    });
    throw new SeatUnsure(error);
  }
}
