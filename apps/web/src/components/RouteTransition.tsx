"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pathChanged, runPageTransition } from "@/lib/pageTransition";
import { isBackLink, isPageLink } from "@/lib/routeTransition";
import { useOnChange } from "@/lib/useOnChange";

export function RouteTransition() {
  const path = usePathname();

  useOnChange(path, pathChanged);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link) return;
      const ok = isPageLink(
        e,
        {
          href: link.href,
          target: link.target,
          download: link.hasAttribute("download"),
          origin: link.origin,
        },
        { origin: location.origin, pathname: location.pathname },
      );
      if (!ok) return;
      const hero = link.querySelector<HTMLElement>("[data-vt-hero]");
      runPageTransition(() => undefined, {
        back: isBackLink({ ariaLabel: link.getAttribute("aria-label"), className: link.className }),
        ...(hero ? { hero: { el: hero, name: "card-hero" } } : {}),
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return null;
}
