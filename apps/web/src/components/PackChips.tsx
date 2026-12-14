"use client";

import { useEffect, useRef, useState } from "react";
import type { Chip } from "@/lib/packFilter";
import { Button } from "./Button";
import { CategoryGlyph } from "./CategoryGlyph";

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
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = row.current;
    const inner = el?.firstElementChild;
    if (!el || !inner) return;
    const measure = () => setOverflows(el.scrollWidth > el.clientWidth + 1);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    watch.observe(inner);
    return () => watch.disconnect();
  }, []);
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
    <div
      className="chips-row"
      ref={row}
      role="toolbar"
      aria-label="Pack categories"
      data-overflow={overflows || undefined}
    >
      <div className="chips">
        {chips.map((c) => (
          <Button
            key={c.id}
            size="chip"
            data-chip={c.id}
            selected={c.id === chosen}
            onClick={() => onChoose(c.id)}
          >
            {c.id === "all" ? null : <CategoryGlyph id={c.id} />}
            <span>{c.label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
