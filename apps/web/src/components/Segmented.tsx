"use client";

import type { ReactNode } from "react";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  /** A small note beside the label, for example "Soon". */
  note?: string;
};

/** A row of exclusive choices (Perps / Predictions, 1H / 1D / 1W, 2x / 3x / 5x / 10x): the chosen one is filled. */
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
  return (
    <div className={`segmented-c ${className}`.trim()} role="group" aria-label={label}>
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
    </div>
  );
}
