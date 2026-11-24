/** What the optional email field holds: nothing, an address, or text that is not shaped like one. */
export type EmailEntry = { kind: "none" } | { kind: "ok"; email: string } | { kind: "bad" };

/** Only the shape: something, an @, something, a dot, something; no spaces. Empty is fine (the field is optional). */
export function readEmail(text: string): EmailEntry {
  const t = text.trim();
  if (t === "") return { kind: "none" };
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t) && t.length <= 254 ? { kind: "ok", email: t } : { kind: "bad" };
}
