import type { Network } from "../config";
import { formatShareDollars, parseUsdc } from "../money";
import type { QuestionPrices } from "../packSplit/types";
import { cheapestAnswer } from "../packSplit/view";
import { formatPrice, type Pack } from "../packs";
import { splitPackPath } from "../routes";
import { allowsPackSplit, type Published, splitDesign } from "../tokenPack/community";

type State = "available" | "waiting" | "full" | "expired" | "paused" | "unsupported";
type ClosedState = Exclude<State, "available">;
type RoomPolicy = { state: "available"; href: string } | { state: ClosedState; href?: never };
export type ModePolicy = {
  room: RoomPolicy;
  split: State;
  /** `returning`: no new Battle is taken, but this Player has one going. */
  battle: RoomPolicy & { returning?: boolean };
};
export const modePolicy: ModePolicy = {
  room: { state: "paused" },
  split: "available",
  battle: { state: "paused" },
};
type BattleAction = "Start a Battle" | "Open your Battle";
type Pair = { low: Pack; high: Pack };

/** The dearest Pack a room takes, in dollars: the rooms program's own limit. */
const ROOM_TOP_PRICE = 500;
/** Collector Crypt sells some prices twice in one collection. The code's prefix, before the collection, tells them apart. */
const familyOf = (pack: Pack) => pack.code.startsWith("ei");

/** Pair the selected Pack with the next price on sale in its collection, looking down only at the top. */
export function roomPair(catalog: readonly Pack[], selectedCode: string): Pair | undefined {
  const selected = catalog.find((pack) => pack.code === selectedCode);
  if (!selected || selected.price > ROOM_TOP_PRICE) return;
  const others = catalog
    .filter((pack) => pack.category.id === selected.category.id && pack.price <= ROOM_TOP_PRICE)
    .sort(
      (a, b) =>
        a.price - b.price ||
        Number(familyOf(b) === familyOf(selected)) - Number(familyOf(a) === familyOf(selected)) ||
        (a.code < b.code ? -1 : 1),
    );
  const above = others.find((pack) => pack.price > selected.price);
  if (above) return { low: selected, high: above };
  const next = others.findLast((pack) => pack.price < selected.price)?.price;
  const below = others.find((pack) => pack.price === next);
  if (below) return { low: below, high: selected };
}

/** The dearest Pack a Battle takes, in dollars: the pool sets both Packs' prices aside until the Cards are handed over. */
const BATTLE_TOP_PRICE = 250;
/** A Battle's Pack is bought back in full, so the Vault's signed price is the insured value to the cent. */
export function battlePack(catalog: readonly Pack[], code: string): Pack | undefined {
  return catalog.find(
    (pack) => pack.code === code && pack.price <= BATTLE_TOP_PRICE && pack.buybackPct === 100,
  );
}

type Game = {
  pair?: Pair;
  kind: "room" | "split" | "battle";
  name: string;
  seats: string;
  rules: string;
  downside?: string;
  state: State;
  label: string;
  entryFrom?: boolean;
  reason: string;
  action:
    | "Try again"
    | "Start a room"
    | BattleAction
    | "Refresh Packs"
    | "Change Pack"
    | "Back to Packs"
    | "See Pack Split";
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

/** The Games for one Pack, each with its entry while the prices are current, also where the Game is not offered. */
export function gamesFor({ network, page, selected, catalog, stale, questions, policy }: Selection): Game[] {
  if (network !== "devnet") return [];
  const pack = catalog.find((p) => p.code === selected);
  const query = splitQuery(network, page, selected);
  const cheapest = questions && questions !== "failed" ? cheapestAnswer(questions) : undefined;
  const price = pack && parseUsdc(String(pack.price));
  const split =
    query && cheapest !== undefined && policy.split === "available"
      ? ({
          state: "available",
          href: `${splitPackPath(selected)}?${new URLSearchParams(query)}`,
          action: "See Pack Split",
        } as const)
      : undefined;
  function offer(
    mode:
      | ClosedState
      | { state: "available"; href: string; action: "Start a room" | BattleAction | "See Pack Split" },
    entry?: bigint,
    reason?: string,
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
      action: alternative ? "See Pack Split" : "Back to Packs",
      href: alternative,
    };
  }
  function roomOffer(): Game {
    const room = { kind: "room", name: "Mystery Pack Rooms", seats: "2 seats" } as const;
    const pair = roomPair(catalog, selected);
    if (!pair) {
      const reason =
        pack && pack.price > ROOM_TOP_PRICE
          ? `Mystery Pack Rooms use Packs up to ${formatPrice(ROOM_TOP_PRICE)}.`
          : "This Game needs a second Pack price in this collection.";
      return { ...room, rules: reason, ...offer("unsupported", undefined, reason) };
    }
    const total = parseUsdc(String(pair.low.price)) + parseUsdc(String(pair.high.price));
    if (total % 2n !== 0n) {
      const reason = "This pair cannot be split evenly.";
      return { ...room, pair, rules: reason, ...offer("unsupported", undefined, reason) };
    }
    const entry = total / 2n;
    const mode = policy.room;
    return {
      ...room,
      pair,
      rules: `Two Players, a ${formatPrice(pair.low.price)} and a ${formatPrice(pair.high.price)} Pack. A fair random pick gives each a 50% chance of either.`,
      ...offer(
        mode.state === "available" ? { ...mode, action: "Start a room" } : mode.state,
        entry,
        mode.state === "paused" ? "Mystery Pack Rooms are not open yet." : undefined,
      ),
    };
  }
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
      return {
        ...offer(
          "unsupported",
          cheapest,
          page?.draft.actions?.split
            ? "This page does not offer Pack Split for this Pack."
            : "This page has not turned on Pack Split.",
        ),
        label: page?.draft.actions?.split ? labels.unsupported : "Off on this page",
      };
    if (split) return offer(split, cheapest);
    if (policy.split !== "available")
      return offer(
        policy.split,
        cheapest,
        policy.split === "paused" ? "Pack Split is not open yet." : undefined,
      );
    return {
      ...offer("unsupported", undefined, "No Answers are offered for this Pack."),
      label: "No Answers offered",
    };
  }
  return [
    roomOffer(),
    {
      kind: "split",
      name: "Pack Split",
      seats: "2 to 6 seats",
      rules: "Buy one Answer about one Card. The true Answer gets the Card.",
      entryFrom: true,
      ...splitOffer(),
    },
    {
      kind: "battle",
      name: "Pack Battles",
      seats: "2 seats",
      rules: "Each rips the same Pack. Higher value wins both Cards.",
      downside: "You can leave with zero Cards.",
      ...(battlePack(catalog, selected)
        ? offer(
            policy.battle.state === "available"
              ? {
                  state: "available",
                  href: policy.battle.href,
                  action: policy.battle.returning ? "Open your Battle" : "Start a Battle",
                }
              : policy.battle.state,
            price,
            policy.battle.state === "paused" ? "Pack Battles are not open yet." : undefined,
          )
        : offer(
            "unsupported",
            price,
            `Pack Battles use Packs up to ${formatPrice(BATTLE_TOP_PRICE)} with a 100% buyback.`,
          )),
    },
  ];
}
export const usdcAmount = (entry: bigint) => `${formatShareDollars(entry).slice(1)} USDC`;
/** An Entry as its Player reads it: whole amounts without cents. */
export const entryAmount = (entry: string) => usdcAmount(BigInt(entry)).replace(".00 ", " ");

export function gamesLine(games: readonly Game[]) {
  let least: bigint | undefined;
  for (const game of games)
    if (game.state === "available" && game.entry !== undefined && (least === undefined || game.entry < least))
      least = game.entry;
  return least === undefined ? "Multiplayer games" : `Multiplayer games from ${usdcAmount(least)}`;
}
