import type { Network } from "./config";
import { CARDS, CREATOR_PAGES, HOME, mintPath, parseRoute, type Route, TOKENS } from "./routes";

export type Tab = "packs" | "tokens" | "cards" | "communities";

/** `needsWallet`: a screen that is a wallet's own. A tap with none connected asks for one first, then goes on. */
/** `short`: the phone tab bar's label, where four share the width, when `label` is too long for it. */
export type Destination = { tab: Tab; label: string; short?: string; href: string; needsWallet?: true };

export const DESTINATIONS: readonly Destination[] = [
  { tab: "packs", label: "Packs", href: HOME },
  { tab: "tokens", label: "Tokens", href: TOKENS },
  { tab: "cards", label: "Your Cards", href: CARDS },
  {
    tab: "communities",
    label: "Your communities",
    short: "Communities",
    href: CREATOR_PAGES,
    needsWallet: true,
  },
];

const TAB_OF: Record<Route["name"], Tab | undefined> = {
  home: undefined,
  "token-page": "packs",
  "wallet-link": undefined,
  "split-pack": "packs",
  split: "packs",
  tokens: "tokens",
  "token-buy": "packs",
  cards: "cards",
  card: "cards",
  ticket: "cards",
  "creator-pages": "communities",
  "creator-studio": "communities",
  "check-wallet": undefined,
  checkout: undefined,
  "checkout-demo": undefined,
  developers: undefined,
  terms: undefined,
  unknown: undefined,
};

const ROOT_OF: Record<Tab, Route["name"]> = {
  packs: "token-page",
  tokens: "tokens",
  cards: "cards",
  communities: "creator-pages",
};

export function tabOf(path: string): Tab | undefined {
  return TAB_OF[parseRoute(path).name];
}

/**
 * The site's footer and tab bar, and its devnet notices: drawn around every screen but another app's checkout window and
 * the demo app that opens it, or a Wallet link.
 */
export function showsSiteChrome(path: string): boolean {
  const route = parseRoute(path).name;
  return route !== "checkout" && route !== "checkout-demo" && route !== "wallet-link";
}

export function showsDevnetFunds(path: string): boolean {
  const route = parseRoute(path).name;
  return showsSiteChrome(path) && route !== "check-wallet";
}

export type NavItem = Destination & { current: "page" | "true" | undefined };

export function navItems(path: string): NavItem[] {
  const parsed = parseRoute(path);
  const route = parsed.name;
  const tab = TAB_OF[route];
  return DESTINATIONS.map((d) => ({
    ...d,
    href: d.tab === "packs" && parsed.name === "token-page" ? mintPath(parsed.mint) : d.href,
    current: d.tab !== tab ? undefined : ROOT_OF[d.tab] === route ? "page" : "true",
  }));
}

/** `connected` is false only once it is known that no wallet is connected: a wallet still being restored counts. */
export function tapOn(
  item: NavItem,
  { connected = true }: { connected?: boolean } = {},
): "top" | "go" | "connect" {
  if (item.needsWallet && !connected) return "connect";
  return item.current === "page" ? "top" : "go";
}

export const FULL_SCREEN_FLOWS = ["rip", "guide", "approval"] as const;
export type Flow = (typeof FULL_SCREEN_FLOWS)[number];

export function createNavState() {
  const flows = new Set<symbol>();
  let standIn: { path: string; network: Network | undefined } | undefined;
  let wanted: { href: string; from: string } | undefined;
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
    /** A tap that asked for a wallet first: where it was going, and the screen it was tapped on. */
    wantAfterConnect(href: string, from: string): void {
      wanted = { href, from };
    },
    /** Once a wallet is connected: true, one time, for the tap's own destination while she is still on that screen. */
    takeWanted(href: string, at: string): boolean {
      if (wanted?.href !== href) return false;
      const still = wanted.from === at;
      wanted = undefined;
      return still;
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
