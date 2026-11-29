import type { ReactNode } from "react";

/**
 * A sentence with an info button at its end. The last word and the button share one no-wrap span, so the button can never
 * wrap alone to the start of a line, where it would sit apart from what it explains and, on a phone, against the window edge.
 */
export function InfoTail({ text, children }: { text: string; children: ReactNode }) {
  const trimmed = text.trimEnd();
  const cut = trimmed.lastIndexOf(" ") + 1;
  return (
    <>
      {trimmed.slice(0, cut)}
      <span className="info-tail">
        {trimmed.slice(cut)}
        {children}
      </span>
    </>
  );
}
