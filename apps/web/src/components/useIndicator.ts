"use client";

import { type RefObject, useLayoutEffect, useState } from "react";

export type IndicatorBox = { x: number; y: number; w: number; h: number };

/**
 * Where the chosen item of a group sits inside its container, for one indicator that slides between items instead of each
 * item filling itself. `ready` is false until the first measure, so the first paint has no slide; the group keeps its own
 * selected style until then (server render, no script).
 */
export function useIndicator(
  container: RefObject<HTMLElement | null>,
  selector: string,
  deps: readonly unknown[],
): { box: IndicatorBox | undefined; animate: boolean } {
  const [box, setBox] = useState<IndicatorBox>();
  const [animate, setAnimate] = useState(false);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const measure = () => {
      const el = root.querySelector<HTMLElement>(selector);
      if (!el) return setBox(undefined);
      setBox({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    };
    measure();
    const frame = requestAnimationFrame(() => setAnimate(true));
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [container, selector, ...deps]);

  return { box, animate };
}
