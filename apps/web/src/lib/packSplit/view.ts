// What a split's page shows (ticket 77, screens 2A and 3A) to the Player looking at it: the seats around the pack, the
// step it is at, and once the Card is decided whether it is theirs.
import type { QuestionPrices, SplitSummary } from "./types";

export type SplitStage =
  | "filling"
  | "buying"
  | "opening"
  | "won"
  | "lost"
  | "decided"
  | "refunding"
  | "refunded"
  | "reimbursing"
  | "reimbursed";

export type Seat = { label: string; price: string; holder?: string };

export type SplitScreen = {
  stage: SplitStage;
  title: string;
  taken: number;
  of: number;
  /** Seconds left to fill, while filling. */
  fillsIn?: number;
  /** While the pack opens: when everyone is paid back if the Card cannot be decided (unix seconds). */
  paidBackBy?: number;
  /** The viewer's answer, when they hold one. */
  mine?: number;
  seats: Seat[];
  card?: string;
  winner?: number;
};

/** How long a split has to fill before everyone is refunded (the SplitConfig's join window), as every split screen states it. */
export const FILL_MINUTES = 30;

export const shortAddress = (address: string) => `${address.slice(0, 5)}...${address.slice(-4)}`;

export function splitScreen(split: SplitSummary, me: string | undefined, now: number): SplitScreen {
  const mineAt = split.answers.findIndex((a) => a.holder !== undefined && a.holder === me);
  const mine = mineAt >= 0 ? mineAt : undefined;
  const seats = split.answers.map((a) => {
    const seat: Seat = { label: a.label, price: a.price };
    if (a.holder !== undefined) seat.holder = a.holder === me ? "You" : shortAddress(a.holder);
    return seat;
  });
  const base = {
    title: split.title,
    taken: split.answers.filter((a) => a.holder !== undefined).length,
    of: split.answers.length,
    seats,
    ...(mine === undefined ? {} : { mine }),
  };
  if (split.outcome) {
    const { card, answer } = split.outcome;
    const stage = mine === undefined ? "decided" : mine === answer ? "won" : "lost";
    return { ...base, stage, card, winner: answer };
  }
  const allRefunded = split.answers.every((a) => a.holder === undefined || a.refunded);
  switch (split.state) {
    case "Open":
      return now > split.joinDeadline
        ? { ...base, stage: "refunding" }
        : { ...base, stage: "filling", fillsIn: split.joinDeadline - now };
    case "Full":
      return { ...base, stage: now > split.buyDeadline ? "refunding" : "buying" };
    case "Paid":
      return now > split.decideDeadline
        ? { ...base, stage: "reimbursing" }
        : { ...base, stage: "opening", paidBackBy: split.decideDeadline };
    case "Reimbursed":
      return { ...base, stage: "reimbursed" };
    case "Refunding":
    case "Cancelled":
      return { ...base, stage: allRefunded ? "refunded" : "refunding" };
    case "Done":
      // decided, but its outcome not read yet
      return { ...base, stage: "opening" };
    case "Closed":
      return { ...base, stage: "refunded" };
  }
}

export type SeatAction = "take" | "invite" | "connect";

/**
 * What pressing a seat does while the split fills: a free seat invites someone for the Player who holds a seat, is taken
 * by a visitor with a wallet, and connects one for a visitor without. A taken seat, or any seat once filling ended, does nothing.
 */
export function seatAction(screen: SplitScreen, index: number, hasWallet: boolean): SeatAction | undefined {
  if (screen.stage !== "filling" || screen.seats[index]?.holder !== undefined) return undefined;
  if (screen.mine !== undefined) return "invite";
  return hasWallet ? "take" : "connect";
}

/** "22m", "1h 05m": the time left to fill, as the seats show it. */
export function formatWait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

/** "$9.54", "$15.00": a split's prices always show their cents, so the answers line up. */
export function formatPrice(micro: bigint): string {
  const cents = (micro + 5_000n) / 10_000n;
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

/**
 * The split card under Rip (mockup M4): the cheapest seat on the pack today and, when splits are filling, how many, with a
 * dot for each Player already in one.
 */
export function splitCard(
  prices: readonly QuestionPrices[],
  splits: readonly Pick<SplitSummary, "state" | "answers">[],
): { line: string; players: number } {
  const cheapest = prices
    .flatMap((q) => q.answers.map((a) => BigInt(a.price)))
    .reduce((low, p) => (low === undefined || p < low ? p : low), undefined as bigint | undefined);
  const from = cheapest === undefined ? "" : formatPrice(cheapest);
  const open = splits.filter((s) => s.state === "Open");
  const players = open.reduce((n, s) => n + s.answers.filter((a) => a.holder !== undefined).length, 0);
  if (open.length === 0) return { line: `Seats from ${from}`, players };
  return {
    line: `${open.length} ${open.length === 1 ? "split" : "splits"} filling · seats from ${from}`,
    players,
  };
}
