"use client";

import { useEffect, useRef, useState } from "react";

const FLASH_MS = 600;
const FADE_MS = 160;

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
