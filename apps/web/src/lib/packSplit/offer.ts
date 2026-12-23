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

/** An Answer free in a Split that waits: the one a Player wants, at the price they agreed to or less. */
export type Waiting = { split: SplitSummary; answer: number };
type Wanted = Pick<SplitSummary, "machine" | "question"> & { label: string; price: string };

export function waitingFor(
  { machine, question, label, price }: Wanted,
  open: readonly SplitSummary[],
  { network, me, now }: Pick<SplitContext, "network"> & { me: string; now: number },
): Waiting | undefined {
  const held = (s: SplitSummary) => s.answers.filter((a) => a.holder !== undefined);
  return publicSplits(open, { network })
    .filter(
      (s) =>
        s.state === "Open" &&
        s.machine === machine &&
        s.question === question &&
        s.joinDeadline - now > JOIN_MARGIN_SECS &&
        held(s).length > 0 &&
        held(s).every((a) => a.holder !== me),
    )
    .flatMap((split) => {
      const answer = split.answers.findIndex(
        (a) => a.holder === undefined && a.label === label && BigInt(a.price) <= BigInt(price),
      );
      return answer < 0 ? [] : [{ split, answer }];
    })
    .sort(
      (a, b) => held(b.split).length - held(a.split).length || a.split.joinDeadline - b.split.joinDeadline,
    )[0];
}

/** How much sooner than the Player's own a Split may run out and still be worth moving to. */
const SOONER_SECS = 300;

/** For a Player still alone in the Split they opened: another that waits with their own Answer free. */
export function waitingMatch(
  mine: SplitSummary,
  me: string | undefined,
  open: readonly SplitSummary[],
  now: number,
): Waiting | undefined {
  const held = mine.answers.filter((a) => a.holder !== undefined);
  const seat = held[0];
  if (!mine.context || mine.state !== "Open" || now > mine.joinDeadline) return undefined;
  if (!seat || held.length !== 1 || me === undefined || seat.holder !== me) return undefined;
  const lasting = open.filter((s) => s.joinDeadline >= mine.joinDeadline - SOONER_SECS);
  return waitingFor({ ...mine, ...seat }, lasting, { network: mine.context.network, me, now });
}
