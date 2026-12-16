"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { NETWORK, type Network } from "@/lib/config";
import {
  type Flow,
  type NavItem,
  navItems,
  navState,
  showsDevnetFunds,
  showsSiteChrome,
} from "@/lib/navigation";

export function useScreenPath(): string {
  const path = usePathname() ?? "/";
  const standIn = useSyncExternalStore(navState.subscribe, navState.standIn, () => undefined);
  return standIn ?? path;
}

/**
 * The tabs for the screen at this address, its query included: a token's page and the home screen share a path.
 * It reads the query, so whoever draws it stands under a Suspense with `usePathNavItems` as the fallback.
 */
export function useNavItems(): NavItem[] {
  const path = usePathname() ?? "/";
  const query = useSearchParams()?.toString() ?? "";
  const standIn = useSyncExternalStore(navState.subscribe, navState.standIn, () => undefined);
  return navItems(standIn ?? (query ? `${path}?${query}` : path));
}

export function usePathNavItems(): NavItem[] {
  return navItems(useScreenPath());
}

export function useShowsDevnetFunds(): boolean {
  return showsDevnetFunds(useScreenPath());
}

export function useShowsSiteChrome(): boolean {
  return showsSiteChrome(useScreenPath());
}

export function useBarHidden(): boolean {
  return useSyncExternalStore(navState.subscribe, navState.barHidden, () => false);
}

export function useFullScreenFlow(flow: Flow): void {
  useEffect(() => navState.enter(flow), [flow]);
}

export function useShownNetwork(): Network {
  return useSyncExternalStore(navState.subscribe, navState.standInNetwork, () => undefined) ?? NETWORK;
}

export function useStandsFor(path: string | undefined, network?: Network): void {
  useEffect(() => (path === undefined ? undefined : navState.standFor(path, network)), [path, network]);
}
