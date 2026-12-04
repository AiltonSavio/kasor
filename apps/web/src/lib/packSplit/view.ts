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
  fillsIn?: number;
  paidBackBy?: number;
  mine?: number;
  seats: Seat[];
  card?: string;
  winner?: number;
};

export const FILL_MINUTES = 30;

export const MISSING_AFTER_MS = 15_000;

/** What a split's page shows while the server does not list its split: a split just opened takes a moment to appear. */
export function splitMissing(sinceOpenedMs: number): "waiting" | "missing" {
  return sinceOpenedMs < MISSING_AFTER_MS ? "waiting" : "missing";
}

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
      return { ...base, stage: "opening" };
    case "Closed":
      return { ...base, stage: "refunded" };
  }
}

const SEAT_LINE: Partial<Record<SplitStage, string>> = {
  buying: "Buying the pack",
  opening: "Opening the pack",
  refunding: "Money on its way back",
  reimbursing: "Money on its way back",
  won: "The Card is yours",
  lost: "See what came out",
};

/** The row on Your Cards that leads back to a split the Player holds an answer in, while there is something to see. */
export function seatRow(
  split: SplitSummary,
  me: string | undefined,
  now: number,
  watched: boolean,
): { answer: string; line: string } | undefined {
  const screen = splitScreen(split, me, now);
  const answer = screen.mine === undefined ? undefined : split.answers[screen.mine]?.label;
  if (answer === undefined) return undefined;
  if (screen.fillsIn !== undefined) return { answer, line: `${formatWait(screen.fillsIn)} left to fill` };
  if (watched && (screen.stage === "won" || screen.stage === "lost")) return undefined;
  const line = SEAT_LINE[screen.stage];
  return line === undefined ? undefined : { answer, line };
}

export type SeatAction = "take" | "invite" | "connect";

export function seatAction(screen: SplitScreen, index: number, hasWallet: boolean): SeatAction | undefined {
  if (screen.stage !== "filling" || screen.seats[index]?.holder !== undefined) return undefined;
  if (screen.mine !== undefined) return "invite";
  return hasWallet ? "take" : "connect";
}

export function formatWait(seconds: number): string {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatPrice(micro: bigint): string {
  const cents = (micro + 5_000n) / 10_000n;
  return `$${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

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

export const SPLIT_CARD_ART = 3;

/** The pictures on a pack's split card: its latest pulls, then the Cards it holds, each Card once. */
export function splitCardArt(
  pulls: readonly { address: string; image?: string | undefined }[],
  held: readonly { address: string; image?: string | undefined }[],
): string[] {
  const seen = new Set<string>();
  const art: string[] = [];
  for (const card of [...pulls, ...held]) {
    if (!card.image || seen.has(card.address)) continue;
    seen.add(card.address);
    art.push(card.image);
    if (art.length === SPLIT_CARD_ART) break;
  }
  return art;
}
