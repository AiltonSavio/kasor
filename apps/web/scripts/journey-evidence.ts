// What must hold for a finished Mystery Pack Room, from the chain, the site's answers and each Player's own screen.
type Pair<T> = [T, T];
export type RoomFacts = {
  entry: bigint;
  /** The two Packs' prices, in the Terms' order. */
  prices: Pair<bigint>;
  seats: Pair<{ player: string; mint: string }>;
  /** Each Player's USDC before the first Entry and after the last handover. */
  before: Pair<bigint>;
  after: Pair<bigint>;
  /** `owner` is read from the chain; the rest is what the site says. */
  packs: Pair<{ order: string; seat: number; card: string; cents: number; owner: string }>;
  /** Which Seat the network's draw gave each Pack to. */
  proof: { verified: boolean; seats: Pair<number> };
  /** `usdc` is what each owner's USDC changed by. */
  transactions: {
    what: string;
    signature: string;
    finalized: boolean;
    failed: boolean;
    usdc: Record<string, bigint>;
  }[];
  /** Who the Packs are paid to. */
  vault: string;
  /** The transactions each Player's "Receipts and proof" links to. */
  shown: Pair<string[]>;
  /** Cents this room added, by token. */
  added: Record<string, number>;
  /** The whole Leaderboard's, so another game that scores meanwhile fails the check too: run the step again. */
  totals: { before: Record<string, number>; after: Record<string, number> };
};
export type Check = { name: string; ok: boolean; detail: string };

const same = (a: Record<string, number>, b: Record<string, number>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => (a[k] ?? 0) === (b[k] ?? 0));
const words = (value: unknown) =>
  JSON.stringify(value, (_, v) => (typeof v === "bigint" ? Number(v) / 1e6 : v));

export function roomChecks(f: RoomFacts): Check[] {
  const { packs, seats, transactions, vault } = f;
  const paid = f.before.map((b, i) => b - f.after[i]);
  const bought = f.prices.map((_, i) =>
    transactions.filter((t) => t.what === `pay${i}`).map((t) => t.usdc[vault] ?? 0n),
  );
  const expected: Record<string, number> = {};
  for (const { seat, cents } of packs) expected[seats[seat].mint] = (expected[seats[seat].mint] ?? 0) + cents;
  const moved = Object.fromEntries(
    Object.keys(expected).map((m) => [m, (f.totals.after[m] ?? 0) - (f.totals.before[m] ?? 0)]),
  );
  const unfinished = transactions.filter((t) => !t.finalized || t.failed).map((t) => t.what);
  const signatures = transactions.map((t) => t.signature);
  const check = (name: string, ok: boolean, detail: unknown): Check => ({ name, ok, detail: words(detail) });
  return [
    check(
      "each Player paid one Entry",
      paid.every((p) => p === f.entry),
      paid,
    ),
    check(
      "two separate orders",
      packs[0].order !== packs[1].order && packs[0].card !== packs[1].card,
      packs.map((p) => [p.order, p.card]),
    ),
    check(
      "each Pack bought once at its price",
      bought.every((b, i) => b.length === 1 && b[0] === f.prices[i]),
      bought,
    ),
    check(
      "the draw is verified and names these seats",
      f.proof.verified && packs.every((p, i) => p.seat === f.proof.seats[i]),
      f.proof,
    ),
    check(
      "each Card is with its Player",
      packs.every((p) => p.owner === seats[p.seat].player),
      packs.map((p) => p.owner),
    ),
    check("every transaction is final", !unfinished.length, unfinished),
    check(
      "both Players see the chain's receipts",
      f.shown.every((s) => signatures.length > 0 && signatures.every((sig) => s.includes(sig))),
      f.shown.map((s) => s.length),
    ),
    check("the room scored each Card for its token", same(f.added, expected), f.added),
    check("the weekly totals moved by the score", same(moved, expected), moved),
  ];
}
