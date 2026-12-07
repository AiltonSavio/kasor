"use client";

import { useQueryClient } from "@tanstack/react-query";
// The context `useRouter` reads, read here without its throw, so a preloading row renders where no router is mounted.
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { type RefCallback, useCallback, useContext, useEffect, useRef, useState } from "react";
import { preloadsInView, type Screens, thisConnection } from "@/lib/preload";

/** How long an element stays in view before it counts as seen, so a list scrolled past preloads nothing. */
export const SEEN_AFTER_MS = 300;

export type Preload = (
  client: ReturnType<typeof useQueryClient>,
  screens: Screens,
  how: { fingerDown: boolean },
) => void;

/** The page's data cache and router, for a preload that is not tied to an element (the selected pack, Your Cards). */
export function usePreloadTools() {
  return { client: useQueryClient(), screens: useContext(AppRouterContext) as Screens };
}

/**
 * Preloads a link's screen and data when it has been in view for a moment (on a connection `preloadsInView` allows),
 * and whenever a finger goes down on it, a pointer comes over it or it takes focus. Spread the result on the link.
 */
export function usePreload(preload: Preload) {
  const { client, screens } = usePreloadTools();
  const latest = useRef(preload);
  latest.current = preload;
  const [element, setElement] = useState<Element | null>(null);
  const run = useCallback(
    (fingerDown: boolean) => latest.current(client, screens, { fingerDown }),
    [client, screens],
  );

  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined" || !preloadsInView(thisConnection())) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watcher = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer);
        if (!entry?.isIntersecting) return;
        timer = setTimeout(() => {
          watcher.disconnect();
          run(false);
        }, SEEN_AFTER_MS);
      },
      { threshold: 0.5 },
    );
    watcher.observe(element);
    return () => {
      clearTimeout(timer);
      watcher.disconnect();
    };
  }, [element, run]);

  return {
    ref: setElement as RefCallback<Element>,
    onPointerDown: () => run(true),
    onPointerEnter: () => run(false),
    onFocus: () => run(false),
  };
}
