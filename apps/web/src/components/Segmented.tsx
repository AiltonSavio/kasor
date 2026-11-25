"use client";

import { type ReactNode, useRef } from "react";
import { useIndicator } from "./useIndicator";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** A small note beside the label, for example "Soon". */
  note?: string;
};

/** A row of exclusive choices (Perps / Predictions, 1H / 1D / 1W, 2x / 3x / 5x / 10x): the chosen one is filled, by one
 * indicator that slides from the old choice to the new one. */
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
  const { box, animate } = useIndicator(root, ".seg-c.on", [value, options.length]);
  return (
    <fieldset
      ref={root}
      className={`segmented-c ${box ? "seg-js" : ""} ${className}`.trim()}
      aria-label={label}
    >
      {box ? (
        <span
          className={animate ? "seg-indicator slide" : "seg-indicator"}
          style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
          aria-hidden="true"
        />
      ) : null}
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          disabled={disabled || o.disabled}
          className={o.value === value ? "seg-c on" : "seg-c"}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.note ? <span className="seg-note">{o.note}</span> : null}
        </button>
      ))}
    </fieldset>
  );
}
