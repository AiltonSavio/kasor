import type { ReactNode } from "react";
import { Num } from "./Num";

/** The one big number of a screen: a small label over a very large figure, in the state's tone. */
export function BigNumber({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  tone?: "profit" | "loss" | "neutral";
}) {
  return (
    <div className={`big-number tone-${tone}`}>
      <span className="big-label">{label}</span>
      <span className="big-value">{typeof value === "string" ? <Num value={value} /> : value}</span>
    </div>
  );
}
