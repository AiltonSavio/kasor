import { sideWon } from "../../pm/market";
import { type Position, remembered } from "../../pm/position";
import type { PositionRead } from "../../pm/positionRead";
import { afterAnswer, playerOffer, type Venue } from "../venue";

export const PM_READ_EVERY_MS = 10_000;
export const PM_SETTLE_EVERY_MS = 4_000;

/** A prediction-market Position held in the Player's wallet, its winnings a Repay can take. */
export const pm: Venue<"pm", Position, { read?: PositionRead }> = {
  key: "pm",
  recall: (ref, store, network) => remembered(ref, store, network) ?? undefined,
  start: () => ({}),
  looks: {
    settle: (position, _facts, env, ctx) =>
      ctx.ref ? env.reads.pm.settle(ctx.ref, position) : Promise.resolve(position),
    read: (position, _facts, env) => env.reads.pm.read(position),
  },
  absorb(position, facts, look, value) {
    if (look === "settle") return { stored: position, facts, recall: value !== position };
    return { stored: position, facts: { ...facts, read: value as PositionRead } };
  },
  due: (position, _facts, looked) =>
    position.pending
      ? { settle: afterAnswer(PM_SETTLE_EVERY_MS, looked.settle) }
      : { read: afterAnswer(PM_READ_EVERY_MS, looked.read) },
  show: (position, facts, ctx) => ({
    position,
    ref: ctx.ref ?? { card: "", loanNumber: 0n },
    checking: position.pending !== undefined,
    read: facts.read,
  }),
  offers(position, facts, ctx) {
    const read = facts.read;
    if (!ctx.loan || position.pending || !read || !sideWon(position.side, read.winner) || read.amount <= 0)
      return [];
    return [playerOffer("repay-with-winnings", BigInt(read.amount), ctx)];
  },
};
