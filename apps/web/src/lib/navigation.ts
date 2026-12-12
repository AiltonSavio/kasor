import type { Network } from "./config";
import type { Hidden } from "./hidden";
import { CARDS, HOME, PREDICTIONS, parseRoute, type Route } from "./routes";

export type Tab = "packs" | "predictions" | "cards";

export type Destination = { tab: Tab; label: string; href: string };

export const DESTINATIONS: readonly Destination[] = [
  { tab: "packs", label: "Packs", href: HOME },
  { tab: "predictions", label: "Predictions", href: PREDICTIONS },
  { tab: "cards", label: "Your Cards", href: CARDS },
];

const TAB_OF: Record<Route["name"], Tab | undefined> = {
  home: "packs",
  pack: "packs",
  "split-pack": "packs",
  "pack-or-pump": "packs",
  split: "packs",
  tokens: "packs",
  token: "packs",
  "token-buy": "packs",
  predictions: "predictions",
  positions: "predictions",
  market: "predictions",
  cards: "cards",
  card: "cards",
  ticket: "cards",
  bet: "cards",
  "check-wallet": undefined,
  checkout: undefined,
  "checkout-demo": undefined,
  developers: undefined,
  terms: undefined,
  unknown: undefined,
};

const ROOT_OF: Record<Tab, Route["name"]> = { packs: "home", predictions: "predictions", cards: "cards" };

export function tabOf(path: string): Tab | undefined {
  return TAB_OF[parseRoute(path).name];
}

/**
 * The site's footer and tab bar, and its devnet notices: drawn around every screen but another app's checkout window and
 * the demo app that opens it, which stands for another app.
 */
export function showsSiteChrome(path: string): boolean {
  const route = parseRoute(path).name;
  return route !== "checkout" && route !== "checkout-demo";
}

export function showsDevnetFunds(path: string): boolean {
  const route = parseRoute(path).name;
  return showsSiteChrome(path) && route !== "check-wallet" && TAB_OF[route] !== "predictions";
}

export type NavItem = Destination & { current: "page" | "true" | undefined };

export function destinations(hidden: Hidden[] = []): Destination[] {
  return DESTINATIONS.filter((d) => !hidden.some((h) => h === d.tab));
}

export function navItems(path: string, hidden: Hidden[] = []): NavItem[] {
  const route = parseRoute(path).name;
  const tab = TAB_OF[route];
  return destinations(hidden).map((d) => ({
    ...d,
    current: d.tab !== tab ? undefined : ROOT_OF[d.tab] === route ? "page" : "true",
  }));
}

export function tapOn(item: NavItem): "top" | "go" {
  return item.current === "page" ? "top" : "go";
}

export const FULL_SCREEN_FLOWS = ["rip", "guide", "approval"] as const;
export type Flow = (typeof FULL_SCREEN_FLOWS)[number];

export function createNavState() {
  const flows = new Set<symbol>();
  let standIn: { path: string; network: Network | undefined } | undefined;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const fn of listeners) fn();
  };
  return {
    enter(_flow: Flow): () => void {
      const mine = Symbol();
      flows.add(mine);
      if (flows.size === 1) changed();
      return () => {
        if (flows.delete(mine) && flows.size === 0) changed();
      };
    },
    barHidden: (): boolean => flows.size > 0,
    standFor(path: string, network?: Network): () => void {
      const mine = { path, network };
      standIn = mine;
      changed();
      return () => {
        if (standIn !== mine) return;
        standIn = undefined;
        changed();
      };
    },
    standIn: (): string | undefined => standIn?.path,
    standInNetwork: (): Network | undefined => standIn?.network,
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export const navState = createNavState();
