"use client";

import { useEffect } from "react";

/** The page's top, in the way the Player has asked for: a jump under reduced motion, a short glide otherwise. */
export function scrollToTop(win: Pick<Window, "scrollTo" | "matchMedia"> = window): void {
  const reduced = win.matchMedia("(prefers-reduced-motion: reduce)").matches;
  win.scrollTo({ top: 0, left: 0, behavior: reduced ? "instant" : "smooth" });
}

/** Scrolls to the top when `view` changes: a screen that swaps what it shows must not keep the old one's scroll offset. */
export function useScrollTopOnChange(view: string | undefined): void {
  useEffect(() => {
    if (view !== undefined) scrollToTop();
  }, [view]);
}
