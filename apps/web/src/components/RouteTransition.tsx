"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { pathChanged, runPageTransition } from "@/lib/pageTransition";
import { isBackLink, isPageLink } from "@/lib/routeTransition";

/**
 * A page change is a View Transition: the old page is captured, the router changes the page, and the browser cross-fades the
 * two (see `::view-transition-*(root)` in the styles). It listens for plain clicks on links to other pages, so no link needs
 * changing; a link that holds a Card's picture (`data-vt-hero`) hands that picture to the next page as a shared element. The
 * click itself is left alone: the router handles it while the transition waits for the new path. Browsers without view
 * transitions simply change the page.
 */
export function RouteTransition() {
  const path = usePathname();

  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of path is what ends the wait
  useEffect(() => {
    pathChanged();
  }, [path]);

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
