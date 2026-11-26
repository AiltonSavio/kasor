"use client";

import { type CSSProperties, useEffect, useState } from "react";
import { type CountdownKind, countdown, startTicker } from "@/lib/countdown";

/**
 * The one countdown: a Buyback Window ("left to sell back") or a Loan's Deadline ("left to repay"), as a figure in tabular digits
 * over a thin bar of the time still left. Steel while there is plenty, amber at three days, a live hh:mm:ss on the last day, then
 * "Window closed" or "Deadline passed". It keeps its own clock, ticking only as often as the figure can change.
 */
export function Countdown({
  endsAt,
  startsAt,
  kind,
  size = "row",
}: {
  /** Unix seconds. */
  endsAt: number;
  /** Unix seconds; without it no bar is drawn. */
  startsAt?: number;
  kind: CountdownKind;
  size?: "row" | "tile" | "large";
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    setNowMs(Date.now());
    return startTicker(endsAt * 1000, () => setNowMs(Date.now()));
  }, [endsAt]);
  const c = countdown({ endsAt, startsAt, now: Math.floor(nowMs / 1000), kind });
  return (
    <span className={`countdown cd-${c.state} cd-${size}`} role="timer">
      <span className="cd-figure">
        <span className="cd-time">{c.time}</span>
        {c.label ? <span className="cd-label">{c.label}</span> : null}
      </span>
      {c.left !== undefined && c.state !== "ended" ? (
        <span className="cd-bar" aria-hidden="true" style={{ "--left": c.left } as CSSProperties}>
          <span className="cd-fill" />
          {c.state === "last" ? <span className="cd-tip" /> : null}
        </span>
      ) : null}
    </span>
  );
}
