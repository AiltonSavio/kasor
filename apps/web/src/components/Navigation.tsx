"use client";

import type { MouseEvent, ReactNode } from "react";
import { NAV_ICON } from "@/lib/navIcons";
import { type NavItem, tapOn } from "@/lib/navigation";
import { scrollToTop } from "@/lib/scrollTop";
import { IconSvg } from "./CategoryGlyph";
import { IntentLink } from "./IntentLink";
import { useBarHidden, useNavItems } from "./useNav";

function NavLink({ item, className, children }: { item: NavItem; className: string; children: ReactNode }) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (tapOn(item) !== "top" || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    scrollToTop();
  };
  return (
    <IntentLink href={item.href} className={className} aria-current={item.current} onClick={onClick}>
      {children}
    </IntentLink>
  );
}

export function TabBar() {
  const items = useNavItems();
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
  const items = useNavItems();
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
