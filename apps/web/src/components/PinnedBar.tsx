"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";

export function PinnedBar({ className, children }: { className: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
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
