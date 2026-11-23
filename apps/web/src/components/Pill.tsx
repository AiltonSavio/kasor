import type { ReactNode } from "react";

export type Tone = "profit" | "loss" | "amber" | "neutral";

/** A small rounded tag: "Long 5x", "Kept", "+$8.40". The words say it; the tone only adds colour. */
export function Pill({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`pill-tag tone-${tone}`}>{children}</span>;
}
