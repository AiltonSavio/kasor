import { isAddress } from "@solana/kit";
import type { Network } from "../config";

type Kind = "mystery" | "battle" | "split";
export type GameEvidence = {
  network: Network;
  kind: Kind;
  id: string;
  fixture: boolean;
  invalidated: boolean;
  unwound: boolean;
  /** A Pack Battle that ended without both values, so nobody won. */
  undecided?: true;
  /** Final required handover, Unix milliseconds. */
  handoverMs: number | null;
  pulls: {
    /** In a Mystery Pack Room, which of its two Packs, in the Terms' order. */
    index: number;
    /** The Seat the Assignment gave this Pack to. In a Pack Battle, the Seat that opened it, whoever won the Card. */
    seat?: 0 | 1;
    /** The original Seat, or the winning Seat for a Split. */
    mint: string | null;
    symbol: string;
    order: string;
    card: string;
    insuredCents: number | null;
    checkedCents: number | null;
    state: "verified" | "pending" | "compensated" | "failed";
  }[];
};

export const reasons = {
  invalidated: "This result was invalidated.",
  unwound: "The room was unwound.",
  undecided: "There was no Battle: a value never came.",
  compensated: "A Seat was compensated.",
  failed: "A Card could not be delivered.",
  unattributable: "The winning Seat’s mint is unknown.",
  delivery: "Waiting for all Card deliveries to be verified.",
  value: "Waiting for the insured value to be verified.",
};
type Row = { mint: string; symbol: string; total: number; games: number; rank: number };
type Outcome =
  | { state: "scored"; reason?: never }
  | { state: "pending" | "zero"; reason: keyof typeof reasons };
export type Delta = Outcome & { start: number; end: number; rows: (Row & { added: number })[] };
const coverage = { mystery: true, split: true, battle: false };
export type Week = {
  network: Network;
  start: number;
  end: number;
  coverage: typeof coverage;
  pending: number;
  rows: Row[];
};
const day = 86400000;
export function weekOf(ms: number) {
  const start = Math.floor((ms + 3 * day) / (7 * day)) * 7 * day - 3 * day;
  return { start, end: start + 7 * day };
}

function outcome(g: GameEvidence): Outcome {
  const { pulls, kind } = g;
  // A Battle is decided by its two values, wherever the Cards are: a Card that never came still counts for its opener.
  const decided = kind === "battle" && pulls.length === 2 && pulls.every((p) => p.insuredCents !== null);
  if (g.invalidated) return { state: "zero", reason: "invalidated" };
  if (g.unwound) return { state: "zero", reason: "unwound" };
  for (const reason of ["compensated", "failed"] as const)
    if (pulls.some((p) => p.state === reason && !(decided && reason === "compensated")))
      return { state: "zero", reason };
  if (g.undecided) return { state: "zero", reason: "undecided" };
  const size = kind === "split" ? 1 : 2;
  if (
    g.handoverMs === null ||
    !Number.isSafeInteger(g.handoverMs) ||
    pulls.length !== size ||
    pulls.some(
      (p) => (p.state !== "verified" && p.state !== "compensated") || !p.order.trim() || !isAddress(p.card),
    ) ||
    new Set(pulls.map((p) => p.order)).size !== size ||
    new Set(pulls.map((p) => p.card)).size !== size ||
    !pulls.every((_, i) => pulls.some((p) => p.index === i))
  )
    return { state: "pending", reason: "delivery" };
  if (pulls.some((p) => !p.mint || !isAddress(p.mint)))
    return kind === "split"
      ? { state: "pending", reason: "unattributable" }
      : { state: "pending", reason: "delivery" };
  if (
    pulls.some(
      (p) =>
        p.insuredCents === null ||
        !Number.isSafeInteger(p.insuredCents) ||
        p.insuredCents < 0 ||
        p.insuredCents > 100_000_000 ||
        p.insuredCents !== p.checkedCents,
    )
  )
    return { state: "pending", reason: "value" };
  return { state: "scored" };
}

/** How a game ended, or undefined while a Player is still owed a Card or a payment. */
export function finishOf(g: GameEvidence) {
  const at = g.handoverMs;
  if (g.invalidated) return { state: "void", at } as const;
  if (g.unwound) return { state: "recovered", at } as const;
  const result = outcome(g);
  const paid = g.pulls.some((p) => p.state === "compensated");
  if (!paid && (result.state === "scored" || result.reason === "value"))
    return { state: "delivered", at } as const;
  const settled =
    g.pulls.length === 2 && g.pulls.every((p) => p.state === "verified" || p.state === "compensated");
  const over = result.state === "scored" || result.reason === "compensated" || result.reason === "undecided";
  if (settled && over) return { state: "recovered", at } as const;
}
export type Finish = ReturnType<typeof finishOf>;

export function updateEvidence(previous: GameEvidence | undefined, next: GameEvidence) {
  if (!previous) return next;
  const pulls = previous.pulls.slice();
  for (const p of next.pulls) {
    const old = previous.pulls.find((other) => other.index === p.index);
    if (!old) {
      pulls.push(p);
      continue;
    }
    if (
      (old.mint && p.mint && old.mint !== p.mint) ||
      (old.order && p.order && old.order !== p.order) ||
      (old.card && p.card && old.card !== p.card) ||
      (old.seat !== undefined && p.seat !== undefined && old.seat !== p.seat)
    )
      return undefined;
    pulls[pulls.indexOf(old)] = {
      ...p,
      state:
        old.state === "compensated" || (old.state === "failed" && p.state !== "compensated")
          ? old.state
          : p.state,
      ...(old.seat === undefined ? {} : { seat: old.seat }),
      mint: old.mint || p.mint,
      order: old.order || p.order,
      card: old.card || p.card,
    };
  }
  if (outcome(previous).state === "scored" && outcome(next).state !== "zero") return previous;
  return {
    ...next,
    pulls,
    invalidated: previous.invalidated || next.invalidated,
    unwound: previous.unwound || next.unwound,
    handoverMs: previous.handoverMs ?? next.handoverMs,
  };
}

export function board(
  games: readonly GameEvidence[],
  network: Network,
  at: number,
  source: "actual" | "fixtures" = "actual",
) {
  const { start, end } = weekOf(at);
  const latest = new Map<string, GameEvidence>();
  const orders = new Map<string, string>();
  for (const game of games) {
    if (game.network !== network || game.fixture !== (source === "fixtures")) continue;
    const key = `${game.kind}:${game.id}`;
    const next = updateEvidence(latest.get(key), game);
    if (!next || next.pulls.some((p) => orders.has(p.order) && orders.get(p.order) !== key)) continue;
    for (const p of next.pulls) if (p.order) orders.set(p.order, key);
    latest.set(key, next);
  }
  const totals = new Map<string, Row>();
  const results = new Map<string, { outcome: Outcome; added: Map<string, number> }>();
  const contributions = [];
  let pending = 0;
  for (const [key, g] of latest) {
    if (g.handoverMs !== null && (g.handoverMs < start || g.handoverMs >= end)) continue;
    const result = outcome(g);
    const added = new Map<string, number>();
    results.set(key, { outcome: result, added });
    if (result.state === "pending") pending++;
    if (result.state !== "scored") continue;
    for (const p of g.pulls) {
      const { mint, insuredCents } = p;
      if (mint === null || insuredCents === null) throw new Error("Incomplete verified pull");
      contributions.push({
        network,
        kind: g.kind,
        id: g.id,
        ...p,
        mint,
        insuredCents,
        handoverMs: g.handoverMs,
      });
      const row = totals.get(mint) ?? { mint, symbol: p.symbol, total: 0, games: 0, rank: 0 };
      if (!added.has(mint)) row.games++;
      added.set(mint, (added.get(mint) ?? 0) + insuredCents);
      row.total += insuredCents;
      if (!Number.isSafeInteger(row.total)) throw new Error("Weekly insured value exceeds exact cents");
      totals.set(mint, row);
    }
  }
  const rows = [...totals.values()].sort((a, b) => b.total - a.total || (a.mint < b.mint ? -1 : 1));
  rows.forEach((row, i) => {
    row.rank = rows[i - 1]?.total === row.total ? rows[i - 1].rank : i + 1;
  });
  const week: Week = { network, start, end, coverage, pending, rows };
  function delta(id: string, kind: Kind = "mystery"): Delta | undefined {
    const game = results.get(`${kind}:${id}`);
    if (!game) return;
    return {
      ...game.outcome,
      start,
      end,
      rows: rows
        .filter((r) => game.added.has(r.mint))
        .map((r) => ({ ...r, added: game.added.get(r.mint) ?? 0 })),
    };
  }
  return { week, delta, contributions };
}
