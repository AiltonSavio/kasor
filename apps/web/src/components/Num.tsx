"use client";

import { useEffect, useRef, useState } from "react";

const FLASH_MS = 600;
const FADE_MS = 160;

/**
 * A figure that changes in place. `roll` (a P&L, a balance, a total): each digit that changed rolls up out of its column
 * and the new one comes from below, in a clipped line; the first render never rolls. `fade` (a live price, a number being
 * read to decide something): a 120 ms cross-fade, never a roll. Figures are tabular, so the width never changes. The plain
 * text is also in the page for assistive technology. A rolled figure also flashes a faint brass wash that fades in 600 ms.
 */
export function Num({ value, mode = "roll" }: { value: string; mode?: "roll" | "fade" }) {
  const shown = useRef(value);
  const [from, setFrom] = useState<string>();

  useEffect(() => {
    if (shown.current === value) return;
    setFrom(shown.current);
    shown.current = value;
    const t = setTimeout(() => setFrom(undefined), mode === "roll" ? FLASH_MS : FADE_MS);
    return () => clearTimeout(t);
  }, [value, mode]);

  if (from === undefined) return <span className="num">{value}</span>;
  if (mode === "fade") {
    return (
      <span className="num num-fade" key={value}>
        {value}
      </span>
    );
  }
  const cells = rollCells(from, value);
  return (
    <span className="num num-flash">
      <span className="visually-hidden">{value}</span>
      <span aria-hidden="true">
        {cells.map((c) =>
          c.from === undefined ? (
            <span key={c.key}>{c.to}</span>
          ) : (
            <span key={c.key} className="roll-cell">
              <span className="roll-in">{c.to}</span>
              <span className="roll-out">{c.from}</span>
            </span>
          ),
        )}
      </span>
    </span>
  );
}

/** The characters of `next`, each with the digit it replaces when both are digits and differ (matched from the right, so cents line up). */
export function rollCells(prev: string, next: string): { key: number; to: string; from?: string }[] {
  const out: { key: number; to: string; from?: string }[] = [];
  for (let i = 0; i < next.length; i++) {
    const to = next[i] as string;
    const old = prev[prev.length - (next.length - i)];
    out.push({
      key: i,
      to,
      ...(old !== undefined && old !== to && /\d/.test(old) && /\d/.test(to) ? { from: old } : {}),
    });
  }
  return out;
}
