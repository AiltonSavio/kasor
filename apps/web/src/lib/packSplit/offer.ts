// What the pack page's Split tab offers for one question (ticket 77): join a split that is filling with an answer free, at
// that split's own prices, or open a new one at today's prices. Joining first means no Player waits alone in a split
// while another waits in a second one for the same question.
import type { QuestionPrices, SplitSummary } from "./types";

/** A split closing sooner than this is not offered: the Player's approval could land after it closed. */
export const JOIN_MARGIN_SECS = 60;

export type OfferedAnswer = { label: string; price: string; odds: number; taken: boolean };

export type SplitOffer =
  | { kind: "open"; answers: OfferedAnswer[] }
  | { kind: "join"; split: SplitSummary; fillsIn: number; answers: OfferedAnswer[] };

export function splitOffer(input: {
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
      taken(s) < s.answers.length,
  );
  // nearest to full first, then the one that closes soonest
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
