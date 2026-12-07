import table from "./events.json";
import type { MarketRule, Network } from "./market";
import { ruleFor } from "./rules";

/**
 * A market on a dated official event (a banlist change, a tournament's winner, a set's first previews), opened
 * with `pm-operator.ts create event` and resolved by hand from the official page (`resolve --manual --evidence`).
 * Listed by address: the line `create event` prints.
 */
export type EventMarket = { short: string; rule: string; source: string; url: string };

const EVENTS: Record<string, EventMarket | undefined> = table;

export const eventFor = (address: string): EventMarket | undefined => EVENTS[address];

/** The rule a market resolves on: its event's, or its template's. */
export function marketRule(m: { market: string; title: string }, network: Network): MarketRule | undefined {
  const event = eventFor(m.market);
  return event ? { text: event.rule, source: event.source, verifyUrl: event.url } : ruleFor(m.title, network);
}
