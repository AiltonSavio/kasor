import type { ReactNode } from "react";

/**
 * Words that take the light sweep (ticket 101): ivory with a pale gold and cool band passing through. The rule: only a
 * market's chance, as the headline of the market's own screen, takes it; never pack names, list rows or buttons (a main
 * action takes it through `<Button variant="primary" sweep>`). Reduced motion holds a still frame.
 */
export function SweepText({ children }: { children: ReactNode }) {
  return <span className="sweep-text">{children}</span>;
}
