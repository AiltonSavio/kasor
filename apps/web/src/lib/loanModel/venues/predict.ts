import { type BetRead, nextPollDelayMs } from "../../predict/betRead";
import { loadBet, type StoredBet } from "../../predict/store";
import { AT_ONCE, playerOffer, type Venue } from "../venue";

/** What a bet shows before its first read answers. */
export const PLACING_READ: BetRead = {
  state: { kind: "placing" },
  canClaim: false,
  announcedContractsMicro: null,
  figures: { entryPriceUsd: null, markPriceUsd: null, valueUsd: null, pnlUsd: null, paysIfRightUsd: null },
};

type Looked = { stored: StoredBet; read: BetRead };

/** A bet placed through the predict API (or its practice stand-in). */
export const predict: Venue<"predict", StoredBet, { read?: BetRead }> = {
  key: "predict",
  recall: (ref, store) => loadBet(ref, store),
  start: () => ({}),
  looks: {
    read: async (bet, _facts, env, ctx): Promise<Looked> => {
      const stored = (ctx.ref && loadBet(ctx.ref, env.store)) || bet;
      return { stored, read: await env.reads.bet(stored) };
    },
  },
  absorb: (_bet, facts, _look, value) => {
    const { stored, read } = value as Looked;
    return { stored, facts: { ...facts, read } };
  },
  due(_bet, facts, looked) {
    const last = looked.read;
    if (!last) return { read: AT_ONCE };
    if (last.failed || !facts.read) return {};
    const wait = nextPollDelayMs(facts.read.state);
    return { read: wait === null ? undefined : last.heard + wait };
  },
  show: (bet, facts) => ({ bet, read: facts.read }),
  offers(_bet, facts, ctx) {
    const read = facts.read;
    if (!ctx.loan || !read?.canClaim) return [];
    return [playerOffer("claim-winnings", read.figures.paysIfRightUsd ?? 0n, ctx)];
  },
};
