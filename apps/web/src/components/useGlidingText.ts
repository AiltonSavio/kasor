"use client";

import { type MutableRefObject, useRef, useState } from "react";
import { glideText, glideValue } from "@/lib/glide";
import { useOnChange } from "@/lib/useOnChange";

const GLIDE_MS = 200;

export function useGlidingText(target: string, typing: MutableRefObject<boolean>): string {
  const [shown, setShown] = useState(target);
  const current = useRef(target);

  useOnChange(target, (target) => {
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
  });

  return shown;
}
