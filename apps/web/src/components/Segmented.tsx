"use client";

import { type ReactNode, startTransition, useRef, useState } from "react";
import { type IndicatorBox, useIndicator } from "./useIndicator";

export type SegmentedOption<T extends string> = {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  note?: string;
};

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
