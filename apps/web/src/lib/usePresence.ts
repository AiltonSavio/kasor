"use client";

import { useEffect, useState } from "react";

/** Keeps a thing mounted for `exitMs` after it closes, so it can play its exit: `present` says to render it, `closing` to play the exit. */
export function usePresence(open: boolean, exitMs: number): { present: boolean; closing: boolean } {
  const [present, setPresent] = useState(open);
  useEffect(() => {
    if (open) {
      setPresent(true);
      return;
    }
    const t = setTimeout(() => setPresent(false), exitMs);
    return () => clearTimeout(t);
  }, [open, exitMs]);
  return { present: open || present, closing: !open && present };
}
