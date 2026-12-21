import type { Network } from "../config";
import { formatShareDollars, parseUsdc } from "../money";
import type { QuestionPrices } from "../packSplit/types";
import { cheapestAnswer } from "../packSplit/view";
import type { Pack } from "../packs";
import { splitPackPath } from "../routes";
import { allowsPackSplit, type Published, splitDesign } from "../tokenPack/community";

type State = "available" | "waiting" | "full" | "expired" | "paused" | "unsupported";
type ClosedState = Exclude<State, "available">;
type RoomPolicy = { state: "available"; href: string } | { state: ClosedState; href?: never };
const QUALIFIED_PAIR = ["eionepiece_25", "eionepiece_50"] as const;
export type ModePolicy = {
  pair: typeof QUALIFIED_PAIR;
  room: RoomPolicy;
  split: State;
  battle: ClosedState;
};
export const modePolicy: ModePolicy = {
  pair: QUALIFIED_PAIR,
  room: { state: "paused" },
  split: "available",
  battle: "paused",
};
type Game = {
  name: string;
  seats: string;
  rules: string;
  downside: string;
  state: State;
  label: string;
  entryFrom?: boolean;
  reason: string;
  action: "Try again" | "Start a room" | "Refresh Packs" | "Change Pack" | "Back to Packs" | "See Pack Split";
  href?: string;
  entry?: bigint;
};
const labels: Record<State, string> = {
  available: "Open",
  waiting: "Waiting",
  full: "Full",
  expired: "Ended",
  paused: "Not open yet",
  unsupported: "Not for this Pack",
};
const reasons: Record<State, string> = {
  available: "Seats are open.",
  waiting: "A seat is held for another Player.",
  full: "Every seat is taken.",
  expired: "The time to join has passed.",
  paused: "This Game is on hold.",
  unsupported: "This Pack does not have this Game.",
};

export type PageRead = Published | null | undefined | "failed";

export function splitQuery(network: Network, page: PageRead, code: string) {
  if (!page || page === "failed") return;
  const query = { token: page.draft.mint, design: splitDesign(page), source: "button" };
  return allowsPackSplit(network, page, code, query) ? query : undefined;
}

type Selection = {
  network: Network;
  page?: PageRead;
  selected: string;
  catalog: readonly Pack[];
  stale: boolean;
  questions?: readonly QuestionPrices[] | "failed";
  policy: ModePolicy;
};

/** The Games for one Pack, with only current offers allowed to quote a seat. */
export function gamesFor({ network, page, selected, catalog, stale, questions, policy }: Selection): Game[] {
  if (network !== "devnet") return [];
  const pack = catalog.find((p) => p.code === selected);
  const [low, high] = policy.pair.map((code) => catalog.find((p) => p.code === code));
  const qualified = low?.price === 25 && high?.price === 50;
  const roomEntry = qualified
    ? (parseUsdc(String(low.price)) + parseUsdc(String(high.price))) / 2n
    : undefined;
  const query = splitQuery(network, page, selected);
  const cheapest = query && questions && questions !== "failed" ? cheapestAnswer(questions) : undefined;
  const split =
    query && cheapest !== undefined && policy.split === "available"
      ? ({
          state: "available",
          href: `${splitPackPath(selected)}?${new URLSearchParams(query)}`,
          action: "See Pack Split",
        } as const)
      : undefined;
  const canChange =
    policy.room.state === "available" &&
    qualified &&
    [low, high].some((p) => !page || (page !== "failed" && page.draft.packs.includes(p.code)));
  function offer(
    mode: ClosedState | { state: "available"; href: string; action: "Start a room" | "See Pack Split" },
    entry?: bigint,
    reason?: string,
    change = false,
  ): Pick<Game, "state" | "label" | "entry" | "reason" | "action" | "href"> {
    if (stale)
      return {
        state: "paused",
        label: "Prices unavailable",
        reason: "Pack prices need refreshing.",
        action: "Refresh Packs",
      };
    if (!pack)
      return {
        state: "unsupported",
        label: labels.unsupported,
        reason: "This Pack is no longer on sale.",
        action: "Change Pack",
      };
    if (typeof mode !== "string")
      return { ...mode, label: labels.available, reason: reasons.available, entry };
    const alternative = mode !== "unsupported" ? split?.href : undefined;
    return {
      state: mode,
      label: labels[mode],
      entry,
      reason: reason ?? reasons[mode],
      action: change ? "Change Pack" : alternative ? "See Pack Split" : "Back to Packs",
      href: alternative,
    };
  }
  const room = policy.room;
  function splitOffer(): ReturnType<typeof offer> {
    if (stale || !pack) return offer("unsupported");
    if (page === "failed" || (query && questions === "failed"))
      return {
        state: "paused",
        label: "Unavailable",
        reason: "Pack Split could not be checked.",
        action: "Try again",
      };
    if (page === undefined || (query && questions === undefined))
      return {
        state: "waiting",
        label: "Checking",
        reason: page === undefined ? "Checking Pack Split." : "Checking Answer prices.",
        action: "Back to Packs",
      };
    if (!query)
      return offer(
        "unsupported",
        undefined,
        page?.draft.actions?.split
          ? "This page does not offer Pack Split for this Pack."
          : "This page has not turned on Pack Split.",
      );
    if (split) return offer(split, cheapest);
    if (policy.split !== "available") return offer(policy.split, cheapest);
    return offer("unsupported", undefined, "No Answers are offered for this Pack.");
  }
  return [
    {
      name: "Mystery Pack Rooms",
      seats: "2 seats",
      rules:
        "Each Player pays half the total for One Piece Calm Sea ($25) and Trade Wind ($50). A verifiable random selection gives each Player a 50% chance of either Pack. Keep the Card from your Pack.",
      downside: "The $25 Pack costs $12.50 less than your entry.",
      ...(roomEntry !== undefined && (pack === low || pack === high)
        ? offer(
            room.state === "available" ? { ...room, action: "Start a room" } : room.state,
            roomEntry,
            room.state === "paused" ? "Mystery Pack Rooms are not open yet." : undefined,
          )
        : offer("unsupported", undefined, "This Game pairs One Piece Calm Sea and Trade Wind.", canChange)),
    },
    {
      name: "Pack Split",
      seats: "2 to 6 seats",
      rules: "Buy one Answer to a question about one Card. The Card decides which Answer is true.",
      downside: "Only the Player with the true Answer gets the Card.",
      entryFrom: true,
      ...splitOffer(),
    },
    {
      name: "Pack Battles",
      seats: "2 seats",
      rules:
        "Each Player pays for the same $25 Pack and pulls one Card. Higher insured value wins both Cards. On an exact tie each keeps their own Card.",
      downside: "You can leave with zero Cards.",
      ...(pack?.price === 25
        ? offer(
            policy.battle,
            25_000_000n,
            policy.battle === "paused" ? "Pack Battles are not open yet." : undefined,
          )
        : offer("unsupported", undefined, "Pack Battles use a $25 Pack.")),
    },
  ];
}
export const testAmount = (entry: bigint) => `${formatShareDollars(entry).slice(1)} test USDC`;

export function gamesLine(games: readonly Game[]) {
  let least: bigint | undefined;
  for (const game of games)
    if (game.state === "available" && game.entry !== undefined && (least === undefined || game.entry < least))
      least = game.entry;
  return least === undefined ? "Multiplayer games" : `Multiplayer games from ${testAmount(least)}`;
}
