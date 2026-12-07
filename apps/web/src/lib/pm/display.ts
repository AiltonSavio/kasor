import { eventFor } from "./events";
import { type OutsideMarket, subjectArt } from "./outside";
import { type MarketDisplay, parseTitle, templateDisplay } from "./rules";

export type { MarketCategory, MarketDisplay } from "./rules";

const SHORT_TITLES_BY_ADDRESS: Record<string, MarketDisplay> = {
  ya3qxn3RUdFEwYUEZWoKWkhiTFL6LYuZz8JE3pUU4Cz: { short: "Even slot after close?", category: "other" },
  "4x4LvrBgN4PWoXWqnmgtMZFSAb8SivsmnoN4S4godmFy": { short: "Even slot after close?", category: "other" },
  "3iEJaXtFu45K9MHqvRrs8yUbSRNhUYHevvY9AF94HtHq": { short: "Even slot after midnight?", category: "other" },
  BEphj8tQwHiVfCw5cMvMfJmanZQWH5FrmR6MpC4v1BRY: { short: "Test result Yes?", category: "other" },
  "87n9bk7aXuwyWnQ6YAXweYw66vPDDS85epE4UmSFxgSL": { short: "Ten-minute test", category: "other" },
  "7Da6WiEkqRuHNp4N2EVyYfzJXgs7BBxzr1BjMRTPqn3J": { short: "Two Cards on Yes?", category: "other" },
  HX9MWR5xyBMUtqaseKMS1Jssq8z886YZVe4hYtdZshNs: { short: "Retry after borrowing?", category: "other" },
  "2yhmj42z3oYQoy83xU2WYPAqaFUNVGe1HHZZaJmRYFY3": { short: "Ana keeps her Card?", category: "other" },
};

const MAX_SHORT = 40;

function shorten(title: string): string {
  if (title.length <= MAX_SHORT) return title;
  const tail = title.endsWith("?") ? "…?" : "…";
  const room = title.slice(0, MAX_SHORT - tail.length + 1);
  const cut = room.lastIndexOf(" ");
  return `${(cut > 0 ? room.slice(0, cut) : room.slice(0, -1)).replace(/[\s,;:.-]+$/, "")}${tail}`;
}

const OWN_ART: Record<Exclude<MarketDisplay["category"], "world">, string> = {
  sales: "/markets/own-sales.webp",
  packs: "/markets/own-packs.webp",
  events: "/markets/own-events.webp",
  other: "/brand/kasor-seal-brass.svg",
};

/** The picture behind a market's card: drawn in outline, of what the market is about. */
export type ShownMarket = MarketDisplay & { art: string };

function shown(display: MarketDisplay): ShownMarket {
  return { ...display, art: OWN_ART[display.category as keyof typeof OWN_ART] };
}

export function marketDisplay(
  m: { market: string; title: string; outside?: Pick<OutsideMarket, "kind"> },
  now: number,
): ShownMarket {
  if (m.outside) return { short: m.title, category: "world", art: subjectArt(m.outside.kind) };
  const event = eventFor(m.market);
  if (event) return shown({ short: event.short, category: "events" });
  const known = SHORT_TITLES_BY_ADDRESS[m.market];
  if (known) return shown(known);
  const template = parseTitle(m.title);
  if (template) return shown(templateDisplay(template, now));
  return shown({ short: shorten(m.title), category: "other" });
}

export type MarketChip = "all" | "closing" | "events" | "sales" | "packs" | "new";

export const MARKET_CHIPS: readonly { id: MarketChip; label: string }[] = [
  { id: "all", label: "All" },
  { id: "closing", label: "Closing soon" },
  { id: "events", label: "Events" },
  { id: "sales", label: "Sales" },
  { id: "packs", label: "Packs" },
  { id: "new", label: "New" },
];

const SOON_SECS = 6 * 3600;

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
