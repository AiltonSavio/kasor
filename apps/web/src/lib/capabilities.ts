/** What the Attestor's server offers; the ticket shows only what is switched on. */
export type Capabilities = {
  email: boolean;
  /** False when the server says borrowing is switched off; an older server that does not say reads as true. */
  borrowing: boolean;
};

export function parseCapabilities(body: unknown): Capabilities {
  const fields = body as { email?: unknown; borrowing?: unknown } | null;
  return { email: fields?.email === true, borrowing: fields?.borrowing !== false };
}

/** `GET /api/attest/capabilities`. Anything but a clear yes reads as no: no store, no field. */
export async function fetchCapabilities(fetchFn: typeof fetch = fetch): Promise<Capabilities> {
  try {
    const res = await fetchFn("/api/attest/capabilities", { cache: "no-store" });
    return res.ok ? parseCapabilities(await res.json()) : { email: false, borrowing: true };
  } catch {
    return { email: false, borrowing: true };
  }
}
