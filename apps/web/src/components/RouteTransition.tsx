"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { isBackLink, isPageLink } from "@/lib/routeTransition";

type Doc = Document & { startViewTransition?: (update: () => Promise<void>) => { finished: Promise<void> } };

/**
 * A page change is a View Transition: the old page is captured, the router changes the page, and the browser cross-fades the
 * two (see `::view-transition-*(root)` in the styles). It listens for plain clicks on links to other pages, so no link needs
 * changing; a link that holds a Card's picture hands that picture to the next page as a shared element. Browsers without
 * view transitions simply change the page. The update waits for the new path, at most 1.5 s.
 */
export function RouteTransition() {
  const path = usePathname();
  const waiting = useRef<(() => void) | undefined>(undefined);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of path is what ends the wait
  useEffect(() => {
    waiting.current?.();
  }, [path]);

  useEffect(() => {
    const doc = document as Doc;
    if (!doc.startViewTransition) return;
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
      const root = document.documentElement;
      root.dataset.vt = isBackLink({ ariaLabel: link.getAttribute("aria-label"), className: link.className })
        ? "back"
        : "forward";
      // the picture inside the link, if it holds one, travels to the next page as the Card's own
      const hero = link.querySelector<HTMLElement>("[data-vt-hero]");
      if (hero) hero.style.viewTransitionName = "card-hero";
      const transition = doc.startViewTransition?.(
        () =>
          new Promise<void>((resolve) => {
            const done = () => {
              waiting.current = undefined;
              resolve();
            };
            waiting.current = done;
            setTimeout(done, 1500);
          }),
      );
      transition?.finished.finally(() => {
        delete root.dataset.vt;
        if (hero) hero.style.viewTransitionName = "";
      });
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  return null;
}
