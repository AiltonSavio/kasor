"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";

/**
 * A bar fixed to the bottom of the window (Rip, Reclaim, Borrow and trade). It reports its height as `--bar-h` on the
 * page so the page's bottom padding always clears it, whatever it holds: an error line, two buttons, a safe area.
 */
export function PinnedBar({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Replace the loading bar's observer before the browser measures the mounted screen.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const report = () =>
      root.style.setProperty("--bar-h", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    report();
    const watcher = new ResizeObserver(report);
    watcher.observe(el);
    return () => {
      watcher.disconnect();
      root.style.removeProperty("--bar-h");
    };
  }, []);
  return (
    <div ref={ref} className={`pinned-bar ${className}`}>
      {children}
    </div>
  );
}
