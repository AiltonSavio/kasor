"use client";

import { type RefObject, useEffect, useSyncExternalStore } from "react";
import { browserStore } from "@/lib/history";
import { lastListWallet, readShape, readSizes, saveSizes } from "@/lib/yoursShape";
import { YoursSkeleton } from "./Skeletons";

export function useListSizes(root: RefObject<HTMLElement | null>, wallet: string | undefined) {
  useEffect(() => {
    const el = root.current;
    if (!wallet || !el) return;
    const measure = () => {
      const tiles = el.querySelector(".stat-row.totals3");
      const cards = [...el.querySelectorAll(".yours-section > .yours-card")];
      if (!tiles || cards.length === 0) return;
      saveSizes(browserStore(), wallet, document.documentElement.clientWidth, {
        tiles: Number(tiles.getBoundingClientRect().height.toFixed(1)),
        cards: cards.map((c) => Number(c.getBoundingClientRect().height.toFixed(1))),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [root, wallet]);
}

export function SkeletonFromLastVisit({
  wallet,
  sized = true,
}: {
  wallet: string | undefined;
  sized?: boolean;
}) {
  const known = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  if (!known) return <YoursSkeleton />;
  const store = browserStore();
  const who = wallet ?? lastListWallet(store);
  const shape = readShape(store, who);
  const sizes = sized ? readSizes(store, who, document.documentElement.clientWidth, shape.length) : undefined;
  return <YoursSkeleton shape={shape} sizes={sizes} />;
}
