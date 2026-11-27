"use client";

import { useEffect, useRef } from "react";
import type { Chip } from "@/lib/packFilter";
import { CategoryGlyph } from "./CategoryGlyph";

/**
 * The category filter over the carousel: All, then one glass chip per category with its glyph, brass when chosen. On a phone
 * the row scrolls sideways and keeps the chosen chip in view.
 */
export function PackChips({
  chips,
  chosen,
  onChoose,
}: {
  chips: readonly Chip[];
  chosen: string;
  onChoose: (id: string) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(chosen)}"]`);
    if (!el || !row.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const box = row.current.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.left < box.left || r.right > box.right) {
      row.current.scrollTo({
        left: row.current.scrollLeft + r.left - box.left - (box.width - r.width) / 2,
        behavior: reduce ? "auto" : "smooth",
      });
    }
  }, [chosen]);

  return (
    <div className="chips-row" ref={row} role="toolbar" aria-label="Pack categories">
      <div className="chips">
        {chips.map((c) => (
          <button
            key={c.id}
            type="button"
            data-chip={c.id}
            className={c.id === chosen ? "chip on" : "chip"}
            aria-pressed={c.id === chosen}
            onClick={() => onChoose(c.id)}
          >
            {c.id === "all" ? null : <CategoryGlyph id={c.id} />}
            <span>{c.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
