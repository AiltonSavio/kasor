"use client";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { type MouseEvent, type ReactNode, useContext, useEffect } from "react";
import { type NavItem, navState, tapOn } from "@/lib/navigation";
import { scrollToTop } from "@/lib/scrollTop";
import { IntentLink } from "./IntentLink";
import { useScreenPath } from "./useNav";
import { useWallet } from "./WalletContext";

/** A link to one of the destinations: the tab bar's, the header's and the footer's, so a wallet's own screen asks for one first everywhere. */
export function NavLink({
  item,
  className,
  children,
}: {
  item: NavItem;
  className?: string;
  children: ReactNode;
}) {
  const { wallet, restoring, openConnect } = useWallet();
  const router = useContext(AppRouterContext);
  const path = useScreenPath();
  const connected = wallet !== undefined;
  useEffect(() => {
    if (!item.needsWallet) return;
    if (connected) {
      if (navState.takeWanted(item.href, path)) router?.push(item.href);
    } else if (!restoring && navState.takeRestoreFailed(item.href, path)) openConnect();
  }, [connected, restoring, item.needsWallet, item.href, path, router, openConnect]);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    const tap = tapOn(item, { connected, restoring });
    if (tap === "go" || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (tap === "top") return scrollToTop();
    if (tap === "wait") return navState.wantAfterRestore(item.href, path);
    navState.wantAfterConnect(item.href, path);
    openConnect();
  };
  return (
    <IntentLink href={item.href} className={className} aria-current={item.current} onClick={onClick}>
      {children}
    </IntentLink>
  );
}
