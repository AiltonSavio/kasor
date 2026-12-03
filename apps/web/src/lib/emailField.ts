export type EmailEntry = { kind: "none" } | { kind: "ok"; email: string } | { kind: "bad" };

export function readEmail(text: string): EmailEntry {
  const t = text.trim();
  if (t === "") return { kind: "none" };
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) && t.length <= 254 ? { kind: "ok", email: t } : { kind: "bad" };
}
