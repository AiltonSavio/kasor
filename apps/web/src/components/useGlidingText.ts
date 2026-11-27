"use client";

import { type MutableRefObject, useEffect, useRef, useState } from "react";
import { glideText, glideValue } from "@/lib/glide";

const GLIDE_MS = 200;

/**
 * What an amount field shows. The value behind it (`target`) is used at once; only the digits on screen glide to it over 200 ms
 * when it was set by a chip, never while the Player types (`typing` is true for that change), and not under reduced motion.
 */
export function useGlidingText(target: string, typing: MutableRefObject<boolean>): string {
  const [shown, setShown] = useState(target);
  const current = useRef(target);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the target starts a glide
  useEffect(() => {
    const to = Number(target);
    const from = Number(current.current);
    const instant =
      typing.current ||
      !Number.isFinite(to) ||
      !Number.isFinite(from) ||
      target === "" ||
      current.current === "" ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    typing.current = false;
    if (instant) {
      current.current = target;
      setShown(target);
      return;
    }
    const start = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const t = (now - start) / GLIDE_MS;
      if (t >= 1) {
        current.current = target;
        setShown(target);
        return;
      }
      current.current = glideText(glideValue(from, to, t));
      setShown(current.current);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);

  return shown;
}
