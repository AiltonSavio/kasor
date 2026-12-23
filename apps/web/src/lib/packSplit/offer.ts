import type { SplitContext } from "../tokenPack/community";
import type { QuestionPrices, SplitSummary } from "./types";

export const JOIN_MARGIN_SECS = 60;

export type OfferedAnswer = { label: string; price: string; odds: number; taken: boolean };

export type SplitOffer =
  | { kind: "open"; answers: OfferedAnswer[] }
  | { kind: "join"; split: SplitSummary; fillsIn: number; answers: OfferedAnswer[] };

/** The Splits a Player on a token's page may join: those opened from any token's page on this network. */
export const publicSplits = (splits: readonly SplitSummary[], { network }: Pick<SplitContext, "network">) =>
  splits.filter((s) => s.context?.network === network);

export function splitOffer(input: {
  walletOnly?: bigint | undefined;
  prices: QuestionPrices;
  open: readonly SplitSummary[];
  me: string | undefined;
  now: number;
}): SplitOffer {
  const { prices, me, now } = input;
  const taken = (s: SplitSummary) => s.answers.filter((a) => a.holder !== undefined).length;
  const joinable = input.open.filter(
    (s) =>
      s.state === "Open" &&
      s.question === prices.id &&
      s.answers.length === prices.answers.length &&
      s.joinDeadline - now > JOIN_MARGIN_SECS &&
      !s.answers.some((a) => a.holder !== undefined && a.holder === me) &&
      s.answers.some(
        (a) =>
          a.holder === undefined && (input.walletOnly === undefined || BigInt(a.price) <= input.walletOnly),
      ),
  );
  const split = joinable.sort((a, b) => taken(b) - taken(a) || a.joinDeadline - b.joinDeadline)[0];
  if (!split) {
    return { kind: "open", answers: prices.answers.map((a) => ({ ...a, taken: false })) };
  }
  return {
    kind: "join",
    split,
    fillsIn: split.joinDeadline - now,
    answers: split.answers.map((a, i) => ({
      label: a.label,
      price: a.price,
      odds: prices.answers[i]?.odds ?? 0,
      taken: a.holder !== undefined,
    })),
  };
}
