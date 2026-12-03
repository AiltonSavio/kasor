import type { ReactNode } from "react";

export function SweepText({ children }: { children: ReactNode }) {
  return <span className="sweep-text">{children}</span>;
}
