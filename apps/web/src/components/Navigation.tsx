"use client";

import { NAV_ICON } from "@/lib/navIcons";
import type { NavItem } from "@/lib/navigation";
import { IconSvg } from "./CategoryGlyph";
import { NavLink } from "./NavLink";
import { useBarHidden, useNavItems } from "./useNav";

export function TabBar() {
  return <TabBarItems items={useNavItems()} />;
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
          {item.short ?? item.label}
        </NavLink>
      ))}
    </nav>
  );
}

export function HeaderLinks() {
  return <HeaderLinkItems items={useNavItems()} />;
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
