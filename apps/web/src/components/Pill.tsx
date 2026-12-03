import type { ReactNode } from "react";

export type Tone = "profit" | "loss" | "amber" | "neutral";

export function Pill({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`pill-tag tone-${tone}`}>{children}</span>;
}
