"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { type ChancePoint, chanceTicks, stepPath, windowed } from "@/lib/pm/chanceChart";

const AXIS = 52;
const PAD_Y = 14;
const TAG_H = 20;

const percent = (yes: number) => `${(yes * 100).toFixed(1)}%`;

/** The times along the bottom: a few evenly spaced, as a clock time within a day and as a date beyond. */
function timeLabels(from: number, to: number, count: number): { at: number; text: string }[] {
  const span = to - from;
  return Array.from({ length: count }, (_, i) => {
    const at = from + ((i + 0.5) * span) / count;
    const date = new Date(at * 1000);
    const text =
      span <= 36 * 3600
        ? date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
        : date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    return { at, text };
  });
}

/**
 * A market's Yes and No chances over time (ticket 100), as world.xyz draws an event's outcomes: each side a step line in its
 * colour, the scale on the right, times along the bottom, and each side's price now tagged at the right edge.
 */
export function ChanceChart({
  line,
  from,
  to,
  height,
}: {
  line: ChancePoint[];
  /** The window's start and end, in unix seconds. */
  from: number;
  to: number;
  height: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setWidth(el.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, []);
  const points = windowed(line, from);
  const last = points.at(-1);
  const values = points.flatMap((p) => [p.yes, 1 - p.yes]);
  const ticks = chanceTicks(Math.min(...values), Math.max(...values));
  const lo = ticks[0] ?? 0;
  const hi = ticks.at(-1) ?? 1;
  const plot = Math.max(0, width - AXIS);
  const x = (at: number) => ((at - from) / Math.max(1, to - from)) * plot;
  const y = (v: number) => PAD_Y + (1 - (v - lo) / Math.max(0.01, hi - lo)) * (height - 2 * PAD_Y - 24);
  // the two tags keep apart when the prices are close
  const tagY = (v: number) => y(v) - TAG_H / 2;
  let yesTag = last ? tagY(last.yes) : 0;
  let noTag = last ? tagY(1 - last.yes) : 0;
  if (Math.abs(yesTag - noTag) < TAG_H + 2) {
    const mid = (yesTag + noTag) / 2;
    const up = (last?.yes ?? 0) >= 0.5;
    yesTag = mid + (up ? -1 : 1) * ((TAG_H + 2) / 2);
    noTag = mid + (up ? 1 : -1) * ((TAG_H + 2) / 2);
  }
  return (
    <div
      ref={box}
      className="chance-chart"
      style={{ height }}
      role="img"
      aria-label={last ? `Yes at ${percent(last.yes)}, No at ${percent(1 - last.yes)}` : "No trades yet"}
    >
      {width > 0 && last && (
        <svg width={width} height={height} aria-hidden="true">
          {ticks.map((t) => (
            <g key={t}>
              <line className="cc-grid" x1={0} x2={plot} y1={y(t)} y2={y(t)} />
              {/* a tag at the right edge covers the scale's label under it, as world.xyz's does */}
              {[yesTag, noTag].every((tag) => Math.abs(tag + TAG_H / 2 - y(t)) > TAG_H / 2 + 4) && (
                <text className="cc-tick" x={width - 4} y={y(t) + 4} textAnchor="end">
                  {Math.round(t * 100)}%
                </text>
              )}
            </g>
          ))}
          {timeLabels(from, to, plot < 480 ? 3 : 6).map((l) => (
            <text key={l.at} className="cc-time" x={x(l.at)} y={height - 6} textAnchor="middle">
              {l.text}
            </text>
          ))}
          {(["no", "yes"] as const).map((side) => {
            const value = (p: ChancePoint) => (side === "yes" ? p.yes : 1 - p.yes);
            const end = value(last);
            return (
              <g key={side} className={`cc-${side}`}>
                <path className="cc-line" d={stepPath(points, x, (v) => y(side === "yes" ? v : 1 - v))} />
                <line className="cc-tail" x1={x(last.at)} x2={plot} y1={y(end)} y2={y(end)} />
                <circle className="cc-ring" cx={x(last.at)} cy={y(end)} r={7} />
                <circle className="cc-dot" cx={x(last.at)} cy={y(end)} r={3.5} />
                <rect
                  className="cc-tag"
                  x={plot + 2}
                  y={side === "yes" ? yesTag : noTag}
                  width={AXIS - 4}
                  height={TAG_H}
                  rx={TAG_H / 2}
                />
                <text
                  className="cc-tag-text"
                  x={plot + AXIS / 2}
                  y={(side === "yes" ? yesTag : noTag) + 14}
                  textAnchor="middle"
                >
                  {percent(end)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
