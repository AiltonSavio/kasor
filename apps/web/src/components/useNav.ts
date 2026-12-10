"use client";

import { usePathname } from "next/navigation";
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
import { useHidden } from "./useHidden";

function useScreenPath(): string {
  const path = usePathname() ?? "/";
  const standIn = useSyncExternalStore(navState.subscribe, navState.standIn, () => undefined);
  return standIn ?? path;
}

export function useNavItems(): NavItem[] {
  return navItems(useScreenPath(), useHidden());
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
