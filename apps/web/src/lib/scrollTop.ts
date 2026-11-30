"use client";

import { useEffect, useRef } from "react";

/** The page's top, in the way the Player has asked for: a jump under reduced motion, a short glide otherwise. */
export function scrollToTop(win: Pick<Window, "scrollTo" | "matchMedia"> = window): void {
  const reduced = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  win.scrollTo({ top: 0, left: 0, behavior: reduced ? "instant" : "smooth" });
}

/** Whether a screen change scrolls: only from one loaded kind to another, never on the first load (the browser restores the offset on Back). */
export function shouldScrollTop(previous: string | undefined, next: string | undefined): boolean {
  return previous !== undefined && next !== undefined && previous !== next;
}

/** Scrolls to the top when `view` changes from one loaded kind to another: a screen that swaps what it shows must not keep the old one's scroll offset. */
export function useScrollTopOnChange(view: string | undefined): void {
  const previous = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (shouldScrollTop(previous.current, view)) scrollToTop();
    previous.current = view;
  }, [view]);
}
