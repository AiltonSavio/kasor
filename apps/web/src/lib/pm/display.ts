import { type MarketDisplay, parseTitle, templateDisplay } from "./rules";

export type { MarketCategory, MarketDisplay } from "./rules";

/**
 * The markets opened before the templates wrote a short title, or that no template wrote, by address. A new template market
 * needs no entry: its template gives its short title and category.
 */
const SHORT_TITLES_BY_ADDRESS: Record<string, MarketDisplay> = {
  // devnet, read 2026-12-02
  ya3qxn3RUdFEwYUEZWoKWkhiTFL6LYuZz8JE3pUU4Cz: { short: "Even slot after close?", category: "other" },
  "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy": { short: "Even slot after close?", category: "other" },
  "3iEJaXtFu45K9MHqvRrs8yUbSRNhUYHevvY9AF94HtHq": { short: "Even slot after midnight?", category: "other" },
  BEphj8tQwHiVfCw5cMvMfJmanZQWH5FrmR6MpC4v1BRY: { short: "Test result Yes?", category: "other" },
  "87n9bk7aXuwyWnQ6YAXweYw66vPDDS85epE4UmSFxgSL": { short: "Ten-minute test", category: "other" },
  "7Da6WiEkqRuHNp4N2EVyYfzJXgs7BBxzr1BjMRTPqn3J": { short: "Two Cards on Yes?", category: "other" },
  HX9MWR5xyBMUtqaseKMS1Jssq8z886YZVe4hYtdZshNs: { short: "Retry after borrowing?", category: "other" },
  "2yhmj42z3oYQoy83xU2WYPAqaFUNVGe1HHZZaJmRYFY3": { short: "Ana keeps her Card?", category: "other" },
};

/** The longest question the list shows whole. */
const MAX_SHORT = 40;

/** A question no one shortened: cut at the last whole word that fits, still ending as a question. */
function shorten(title: string): string {
  if (title.length <= MAX_SHORT) return title;
  const tail = title.endsWith("?") ? "…?" : "…";
  const room = title.slice(0, MAX_SHORT - tail.length + 1);
  const cut = room.lastIndexOf(" ");
  return `${(cut > 0 ? room.slice(0, cut) : room.slice(0, -1)).replace(/[\s,;:.-]+$/, "")}${tail}`;
}

/**
 * What the list shows of a market at `now`: from the address table, else from the template that wrote its question, else its
 * question shortened. The on-chain question and rule never change: they are what the market resolves on.
 */
export function marketDisplay(m: { market: string; title: string }, now: number): MarketDisplay {
  const known = SHORT_TITLES_BY_ADDRESS[m.market];
  if (known) return known;
  const template = parseTitle(m.title);
  if (template) return templateDisplay(template, now);
  return { short: shorten(m.title), category: "other" };
}

export type MarketChip = "all" | "closing" | "sales" | "packs" | "new";

/** The list's filters: the template categories, between the two that read the clock. */
export const MARKET_CHIPS: readonly { id: MarketChip; label: string }[] = [
  { id: "all", label: "All" },
  { id: "closing", label: "Closing soon" },
  { id: "sales", label: "Sales" },
  { id: "packs", label: "Packs" },
  { id: "new", label: "New" },
];

/** A market is closing soon in its last hours and new in its first. */
const SOON_SECS = 6 * 3600;

/** The markets a chip shows, judged at `at` (when it was chosen, so no card leaves while the Player reads), in the list's order. */
export function marketsFor<M extends { market: string; title: string; start: number; end: number }>(
  chip: MarketChip,
  markets: readonly M[],
  at: number,
): M[] {
  return markets.filter((m) => {
    if (chip === "all") return true;
    if (chip === "closing") return m.end - at <= SOON_SECS;
    if (chip === "new") return at - m.start <= SOON_SECS;
    return marketDisplay(m, at).category === chip;
  });
}
