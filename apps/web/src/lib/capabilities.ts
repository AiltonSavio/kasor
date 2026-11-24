/** What the Attestor's server offers; the ticket shows only what is switched on. */
export type Capabilities = { email: boolean };

export function parseCapabilities(body: unknown): Capabilities {
  const email = (body as { email?: unknown } | null)?.email;
  return { email: email === true };
}

/** `GET /api/attest/capabilities`. Anything but a clear yes reads as no: no store, no field. */
export async function fetchCapabilities(fetchFn: typeof fetch = fetch): Promise<Capabilities> {
  try {
    const res = await fetchFn("/api/attest/capabilities", { cache: "no-store" });
    return res.ok ? parseCapabilities(await res.json()) : { email: false };
  } catch {
    return { email: false };
  }
}
