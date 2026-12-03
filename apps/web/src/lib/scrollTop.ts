"use client";

import { useEffect, useRef } from "react";

export function scrollToTop(win: Pick<Window, "scrollTo" | "matchMedia"> = window): void {
  const reduced = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  win.scrollTo({ top: 0, left: 0, behavior: reduced ? "instant" : "smooth" });
}

export function shouldScrollTop(previous: string | undefined, next: string | undefined): boolean {
  return previous !== undefined && next !== undefined && previous !== next;
}

export function useScrollTopOnChange(view: string | undefined): void {
  const previous = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (shouldScrollTop(previous.current, view)) scrollToTop();
    previous.current = view;
  }, [view]);
}
