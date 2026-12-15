"use client";

import { type ReactNode, type RefObject, useEffect, useSyncExternalStore } from "react";
import { browserStore } from "@/lib/history";
import { lastListWallet, readShape, readSizes, saveSizes } from "@/lib/yoursShape";
import { YoursSkeleton } from "./Skeletons";

export function useListSizes(root: RefObject<HTMLElement | null>, wallet: string | undefined) {
  useEffect(() => {
    const el = root.current;
    if (!wallet || !el) return;
    const measure = () => {
      const tiles = el.querySelector(".yours-totals");
      const cards = [...el.querySelectorAll(".shelf > .shelf-cards")];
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
  banners,
}: {
  wallet: string | undefined;
  sized?: boolean;
  /** The unfinished Purchases' banners, drawn where the collection will draw them. */
  banners?: ReactNode;
}) {
  const known = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  if (!known) return <YoursSkeleton banners={banners} />;
  const store = browserStore();
  const who = wallet ?? lastListWallet(store);
  const shape = readShape(store, who);
  const sizes = sized ? readSizes(store, who, document.documentElement.clientWidth, shape.length) : undefined;
  return <YoursSkeleton shape={shape} sizes={sizes} banners={banners} />;
}
