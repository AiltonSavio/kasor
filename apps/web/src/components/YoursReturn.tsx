"use client";

import { type MouseEvent, type ReactNode, useEffect, useRef } from "react";

type Saved = { href: string; top: number };

/** Where `link` stands in the window by the page's layout: an entrance animation's lift on it or its rows is left out. */
function layoutTop(link: Element, root: Element | null): number {
  let lift = 0;
  for (let at: Element | null = link; at && at !== root; at = at.parentElement) {
    const transform = getComputedStyle(at).transform;
    if (transform && transform !== "none") lift += new DOMMatrixReadOnly(transform).m42;
  }
  return link.getBoundingClientRect().top - lift;
}

/**
 * Brings Carla back to the Card she opened from Your Cards: a tap on a Card link (`data-yours-card`) keeps its address
 * and where it stood in the window for this tab; on the way back, once that link is drawn, it takes the focus and the
 * page scrolls it to the same place.
 */
export function YoursReturn({ wallet, children }: { wallet: string | undefined; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const key = `kasor:collection:${wallet}`;
  const pending = useRef<Saved>(undefined);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
      if (typeof saved?.href === "string" && Number.isFinite(saved.top)) {
        pending.current = { href: saved.href, top: saved.top };
        sessionStorage.removeItem(key);
      }
    } catch {}
  }, [key]);
  useEffect(() => {
    const target = pending.current;
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const link = Array.from(
        root.current?.querySelectorAll<HTMLAnchorElement>("a[data-yours-card]") ?? [],
      ).find((a) => a.getAttribute("href") === target.href);
      if (!link) return;
      link.focus({ preventScroll: true });
      window.scrollBy({ top: layoutTop(link, root.current) - target.top, behavior: "instant" });
      pending.current = undefined;
    });
    return () => cancelAnimationFrame(frame);
  });
  function remember(event: MouseEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element).closest("a[data-yours-card]");
    if (!link) return;
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({ href: link.getAttribute("href"), top: layoutTop(link, root.current) }),
      );
    } catch {}
  }
  return (
    <div ref={root} className="collection" onClickCapture={remember}>
      {children}
    </div>
  );
}
