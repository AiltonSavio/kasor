import type { Network } from "./config";
import { CARDS, HOME, PREDICTIONS, parseRoute, type Route } from "./routes";

/**
 * The app's navigation: the three places a Player goes, which screens belong to each, and the full-screen flows that put the
 * bar away. The phone's tab bar and the wide screen's header links are both drawn from it.
 */
export type Tab = "packs" | "predictions" | "cards";

export type Destination = { tab: Tab; label: string; href: string };

export const DESTINATIONS: readonly Destination[] = [
  { tab: "packs", label: "Packs", href: HOME },
  { tab: "predictions", label: "Predictions", href: PREDICTIONS },
  { tab: "cards", label: "Your Cards", href: CARDS },
];

/** Every screen's tab, or none: a new route does not compile until it is given one here. */
const TAB_OF: Record<Route["name"], Tab | undefined> = {
  home: "packs",
  pack: "packs",
  "split-pack": "packs",
  split: "packs",
  predictions: "predictions",
  market: "predictions",
  cards: "cards",
  card: "cards",
  ticket: "cards",
  bet: "cards",
  "check-wallet": undefined,
  terms: undefined,
  unknown: undefined,
};

/** The tab's own screen, the one its link opens. */
const ROOT_OF: Record<Tab, Route["name"]> = { packs: "home", predictions: "predictions", cards: "cards" };

export function tabOf(path: string): Tab | undefined {
  return TAB_OF[parseRoute(path).name];
}

/** Screens where devnet funding actions belong. The wallet preview only reads mainnet balances. */
export function showsDevnetFunds(path: string): boolean {
  const route = parseRoute(path).name;
  return route !== "check-wallet" && TAB_OF[route] !== "predictions";
}

/** A destination as it is drawn at `path`: `current` is "page" on the tab's own screen and "true" on a screen under it. */
export type NavItem = Destination & { current: "page" | "true" | undefined };

export function navItems(path: string): NavItem[] {
  const route = parseRoute(path).name;
  const tab = TAB_OF[route];
  return DESTINATIONS.map((d) => ({
    ...d,
    current: d.tab !== tab ? undefined : ROOT_OF[d.tab] === route ? "page" : "true",
  }));
}

/** A tap on the tab the Player is already at the top screen of scrolls it to the top; any other opens the tab's screen. */
export function tapOn(item: NavItem): "top" | "go" {
  return item.current === "page" ? "top" : "go";
}

/** The flows that take the whole window: the bar is put away while one is up. */
export const FULL_SCREEN_FLOWS = ["rip", "guide", "approval"] as const;
export type Flow = (typeof FULL_SCREEN_FLOWS)[number];

/**
 * What the bar is told by the screens: the full-screen flows that are up, and the real screen a fixture screen stands in for
 * (so the bar marks that screen's tab on a `/dev` address).
 */
export function createNavState() {
  const flows = new Set<symbol>();
  let standIn: { path: string; network: Network | undefined } | undefined;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const fn of listeners) fn();
  };
  return {
    /** A flow takes the window; the returned function ends it. */
    enter(_flow: Flow): () => void {
      const mine = Symbol();
      flows.add(mine);
      if (flows.size === 1) changed();
      return () => {
        if (flows.delete(mine) && flows.size === 0) changed();
      };
    },
    barHidden: (): boolean => flows.size > 0,
    /** `network` when the fixture shows the screen as on a network other than the build's. */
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
