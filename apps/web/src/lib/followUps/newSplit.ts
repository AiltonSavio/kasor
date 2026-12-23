import { type AttemptChain, resolveAttempt, rpcAttemptChain } from "@kasor/sdk";
import { definitelyNotLanded, fromBase64, NotSent, rpc, transactionSignature } from "../chain";
import { describeError } from "../errorWords";
import { prepareOpenSplit } from "../packSplit/client";
import { arriveAt, EarlierSeat, forgetSeat, seatSettled, sendSeat, settleSeat } from "../packSplit/paidSeat";
import { formatPrice } from "../packSplit/view";
import type { FailedWords, WaitProgress } from "../wait";
import type { AppWallet } from "../wallet/types";
import type { AfterResult, FollowUp, OpenAttempt, SeatOpen } from "./port";

export const SPLIT_NOT_OPENED = "The split was not opened. What you borrowed is in your wallet.";

export const OPEN_UNCONFIRMED =
  "Open the split again: it checks with Solana first and never pays twice. What you borrowed is in your wallet or in the split.";

export type NewSplitExternals = {
  prepare: typeof prepareOpenSplit;
  send: (signed: Uint8Array, lastValidBlockHeight: bigint) => Promise<string>;
  chain: AttemptChain;
};

/**
 * Opens a new split with the borrowed money, from the Player's wallet. A try again after an open whose answer was lost
 * first asks Solana whether it landed, so it never pays twice.
 */
export async function openBorrowedSeat(input: {
  wallet: AppWallet;
  open: SeatOpen;
  onProgress: (progress: WaitProgress) => void;
  deps?: Partial<NewSplitExternals>;
}): Promise<AfterResult<"newSplit">> {
  const { wallet, open } = input;
  const prepare = input.deps?.prepare ?? prepareOpenSplit;
  const chain = input.deps?.chain ?? rpcAttemptChain(rpc, "history");
  const seat = {
    machine: open.machine,
    question: open.question,
    answer: open.answer,
    ...(open.label === undefined ? {} : { label: open.label }),
  };
  const again = (words: FailedWords, retry: Partial<SeatOpen> = {}): AfterResult<"newSplit"> => ({
    ok: false,
    message: words.hint,
    words,
    again: { ...seat, maxPrice: open.maxPrice, ...retry },
  });
  const failed = (e: unknown) =>
    again({ line: "The split was not opened", hint: `${describeError(e)} ${SPLIT_NOT_OPENED}` });
  const unsure = (attempt: OpenAttempt) =>
    again({ line: "We could not confirm the split opened", hint: OPEN_UNCONFIRMED }, { attempt });
  if (open.attempt) {
    const { attempt } = open;
    try {
      const was = await resolveAttempt(attempt, chain);
      if (was.outcome === "unknown") return unsure(attempt);
      if (was.outcome === "landed") {
        forgetSeat(wallet.address, attempt.split);
        return { ok: true, placed: { split: attempt.split } };
      }
    } catch {
      return unsure(attempt);
    }
  }
  let prepared: Awaited<ReturnType<typeof prepareOpenSplit>>;
  try {
    await settleSeat(wallet.address);
    prepared = await prepare(wallet, seat);
  } catch (e) {
    if (e instanceof EarlierSeat) return { ok: true, placed: { split: arriveAt(e) } };
    return failed(e);
  }
  if (prepared.price > open.maxPrice) {
    return again(
      {
        line: "The seat's price went up",
        hint: `This seat now costs ${formatPrice(prepared.price)}, not ${formatPrice(open.maxPrice)}. ${SPLIT_NOT_OPENED} Open the split again to pay ${formatPrice(prepared.price)}.`,
      },
      { maxPrice: prepared.price },
    );
  }
  input.onProgress({ step: "place", approving: true });
  let signed: Uint8Array;
  try {
    signed = await wallet.signTransaction(fromBase64(prepared.transaction));
  } catch (e) {
    return failed(e);
  }
  try {
    if (input.deps?.send) await input.deps.send(signed, prepared.lastValidBlockHeight);
    else await sendSeat(wallet.address, prepared.split, signed, prepared.lastValidBlockHeight);
    return { ok: true, placed: { split: prepared.split } };
  } catch (e) {
    if (e instanceof NotSent || definitelyNotLanded(e)) return failed(e);
    return unsure({
      split: prepared.split,
      signature: transactionSignature(signed),
      lastValidBlockHeight: prepared.lastValidBlockHeight,
    });
  }
}

/** A new split opened with the borrowed money once the Draw has landed. */
export function newSplit(deps?: Partial<NewSplitExternals>): FollowUp<"newSplit"> {
  return {
    check: seatSettled,
    after: ({ choice, wallet, progress, carry }) =>
      openBorrowedSeat({
        wallet,
        open: carry ?? { ...choice.seat, maxPrice: choice.principal },
        onProgress: progress,
        deps,
      }),
    ownMoney: true,
  };
}
