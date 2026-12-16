"use client";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { type MouseEvent, type ReactNode, Suspense, useContext, useEffect } from "react";
import { NAV_ICON } from "@/lib/navIcons";
import { type NavItem, navState, tapOn } from "@/lib/navigation";
import { scrollToTop } from "@/lib/scrollTop";
import { IconSvg } from "./CategoryGlyph";
import { IntentLink } from "./IntentLink";
import { useBarHidden, useNavItems, usePathNavItems, useScreenPath } from "./useNav";
import { useWallet } from "./WalletContext";

function NavLink({ item, className, children }: { item: NavItem; className: string; children: ReactNode }) {
  const { wallet, restoring, openConnect } = useWallet();
  const router = useContext(AppRouterContext);
  const path = useScreenPath();
  const connected = wallet !== undefined;
  useEffect(() => {
    if (connected && item.needsWallet && navState.takeWanted(item.href, path)) router?.push(item.href);
  }, [connected, item.needsWallet, item.href, path, router]);
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    const tap = tapOn(item, { connected: connected || restoring });
    if (tap === "go" || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (tap === "top") return scrollToTop();
    navState.wantAfterConnect(item.href, path);
    openConnect();
  };
  return (
    <IntentLink href={item.href} className={className} aria-current={item.current} onClick={onClick}>
      {children}
    </IntentLink>
  );
}

/** Draws `Bar` with the tabs for this address; while the query is not known yet, with the tabs for its path. */
function WithNavItems({ Bar }: { Bar: (props: { items: NavItem[] }) => ReactNode }) {
  return (
    <Suspense fallback={<PathItems Bar={Bar} />}>
      <AddressItems Bar={Bar} />
    </Suspense>
  );
}

function AddressItems({ Bar }: { Bar: (props: { items: NavItem[] }) => ReactNode }) {
  return <Bar items={useNavItems()} />;
}

function PathItems({ Bar }: { Bar: (props: { items: NavItem[] }) => ReactNode }) {
  return <Bar items={usePathNavItems()} />;
}

export function TabBar() {
  return <WithNavItems Bar={TabBarItems} />;
}

function TabBarItems({ items }: { items: NavItem[] }) {
  const hidden = useBarHidden();
  return (
    <nav className="tabbar" aria-label="Main" inert={hidden}>
      {items.map((item) => (
        <NavLink key={item.tab} item={item} className="tabbar-item">
          <IconSvg
            className="tabbar-icon"
            size={24}
            id={NAV_ICON[item.tab].id}
            shapes={NAV_ICON[item.tab].shapes()}
          />
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function HeaderLinks() {
  return <WithNavItems Bar={HeaderLinkItems} />;
}

function HeaderLinkItems({ items }: { items: NavItem[] }) {
  return (
    <nav className="links header-nav" aria-label="Main">
      {items.map((item) => (
        <NavLink key={item.tab} item={item} className="header-link">
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}
