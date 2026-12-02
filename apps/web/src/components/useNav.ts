"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { type Flow, type NavItem, navItems, navState } from "@/lib/navigation";

/** The three destinations as they are drawn on this screen. */
export function useNavItems(): NavItem[] {
  const path = usePathname() ?? "/";
  const standIn = useSyncExternalStore(navState.subscribe, navState.standIn, () => undefined);
  return navItems(standIn ?? path);
}

export function useBarHidden(): boolean {
  return useSyncExternalStore(navState.subscribe, navState.barHidden, navState.barHidden);
}

/** A full-screen flow says it is up: the tab bar is put away until it ends. */
export function useFullScreenFlow(flow: Flow, up = true): void {
  useEffect(() => (up ? navState.enter(flow) : undefined), [flow, up]);
}

/** A fixture screen says which real screen it shows, so the navigation marks that screen's tab. */
export function useStandsFor(path: string | undefined): void {
  useEffect(() => (path === undefined ? undefined : navState.standFor(path)), [path]);
}
