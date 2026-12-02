"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { NETWORK, type Network } from "@/lib/config";
import { type Flow, type NavItem, navItems, navState, showsDevnetFunds } from "@/lib/navigation";

/** The screen's address, or the real screen's a fixture screen stands in for. */
function useScreenPath(): string {
  const path = usePathname() ?? "/";
  const standIn = useSyncExternalStore(navState.subscribe, navState.standIn, () => undefined);
  return standIn ?? path;
}

/** The three destinations as they are drawn on this screen. */
export function useNavItems(): NavItem[] {
  return navItems(useScreenPath());
}

/** Whether the screen allows the devnet funding controls. */
export function useShowsDevnetFunds(): boolean {
  return showsDevnetFunds(useScreenPath());
}

export function useBarHidden(): boolean {
  return useSyncExternalStore(navState.subscribe, navState.barHidden, () => false);
}

/** A full-screen flow says it is up: the tab bar is put away until it ends. */
export function useFullScreenFlow(flow: Flow): void {
  useEffect(() => navState.enter(flow), [flow]);
}

/** The network this screen is drawn for: the build's, or the one a fixture screen shows its screen as on. */
export function useShownNetwork(): Network {
  return useSyncExternalStore(navState.subscribe, navState.standInNetwork, () => undefined) ?? NETWORK;
}

/** A fixture screen says which real screen it shows, and on which network when not the build's. */
export function useStandsFor(path: string | undefined, network?: Network): void {
  useEffect(() => (path === undefined ? undefined : navState.standFor(path, network)), [path, network]);
}
