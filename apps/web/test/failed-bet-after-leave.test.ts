// Ticket 53 review: a bet that was not placed because the Player left the wait is not a failure: nothing is stored, and the run
// reports a stop. A real failure is stored with its own words and offers the bet again.
import { describe, expect, it, vi } from "vitest";
import { settleFailedBet } from "../src/lib/borrowRun";

const input = (left: boolean) => {
  const save = vi.fn();
  return {
    save,
    args: {
      placed: { message: "The Player left this wait before the transaction was sent." },
      left,
      save,
      ref: { card: "C", loanNumber: 1n },
      owner: "O",
      retry: { loanNumber: 1n, pick: {} as never, title: "t" },
    },
  };
};

describe("a bet that was not placed", () => {
  it("after the Player left: nothing is stored and the run stopped with the Card deposited", () => {
    const { save, args } = input(true);
    expect(settleFailedBet(args)).toMatchObject({ ok: false, stopped: true, deposited: true });
    expect(save).not.toHaveBeenCalled();
  });

  it("otherwise: the failure is stored in the Player's words and the bet can be tried again", () => {
    const { save, args } = input(false);
    args.placed.message = "You declined in your wallet.";
    expect(settleFailedBet(args)).toMatchObject({ ok: true, betFailed: "You declined in your wallet." });
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "failed", message: "You declined in your wallet." }),
    );
  });

  it("after the screen was closed (not Back): a bet that really fails is still stored", () => {
    // closing the screen aborts the run's signal, but the Player did not leave the wait: only `left` says that
    const { save, args } = input(false);
    args.placed.message = "The market closed.";
    expect(settleFailedBet(args)).toMatchObject({ ok: true, betFailed: "The market closed." });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
