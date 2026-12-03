import type { ReactNode } from "react";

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
