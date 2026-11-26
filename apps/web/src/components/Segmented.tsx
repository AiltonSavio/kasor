"use client";

import { type ReactNode, startTransition, useRef, useState } from "react";
import { type IndicatorBox, useIndicator } from "./useIndicator";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** A small note beside the label, for example "Soon". */
  note?: string;
};

/**
 * A row of exclusive choices (Perps / Predictions, 1H / 1D / 1W, 2x / 3x / 5x / 10x): one indicator slides from the old
 * choice to the new one.
 *
 * Two things keep the slide smooth (round 19, measured on the trade ticket):
 * - The labels never change colour on their own. The indicator carries a dark copy of every label, moved the opposite way by
 *   the same transition, so a label is dark exactly where the light pill covers it, on every frame of the slide. (Before, the
 *   new label turned dark at once and sat dark on the dark track for about 100 ms until the pill arrived.)
 * - The tap moves the indicator at once; the screen's own change (`onChange`) renders as a transition after that frame, so a
 *   heavy panel or a new chart never holds the indicator back.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  className = "",
}: {
  label: string;
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  const root = useRef<HTMLFieldSetElement>(null);
  const [pending, setPending] = useState<T>();
  const shown = pending ?? value;
  const { box, animate } = useIndicator(root, ".seg-c.on", [shown, options.length]);
  const choose = (next: T) => {
    if (next === shown) return;
    setPending(next);
    // The screen's change and the hand-back to `value` commit together, so the indicator never steps back in between.
    startTransition(() => {
      onChange(next);
      setPending(undefined);
    });
  };
  return (
    <fieldset
      ref={root}
      className={`segmented-c ${box ? "seg-js" : ""} ${className}`.trim()}
      aria-label={label}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === shown}
          disabled={disabled || o.disabled}
          className={o.value === shown ? "seg-c on" : "seg-c"}
          onClick={() => choose(o.value)}
        >
          {o.label}
          {o.note ? <span className="seg-note">{o.note}</span> : null}
        </button>
      ))}
      {box ? <SegIndicator box={box} animate={animate} options={options} /> : null}
    </fieldset>
  );
}

/** The light pill over the chosen choice, holding a dark copy of the row's labels moved back by exactly as much as the pill. */
export function SegIndicator<T extends string>({
  box,
  animate,
  options,
}: {
  box: IndicatorBox;
  animate: boolean;
  options: SegmentedOption<T>[];
}) {
  return (
    <span
      className={animate ? "seg-indicator slide" : "seg-indicator"}
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
      aria-hidden="true"
    >
      <span
        className="seg-ink"
        style={{ transform: `translate(${-box.x}px, ${-box.y}px)`, width: box.cw, height: box.ch }}
      >
        {options.map((o) => (
          <span key={o.value} className="seg-c">
            {o.label}
            {o.note ? <span className="seg-note">{o.note}</span> : null}
          </span>
        ))}
      </span>
    </span>
  );
}
