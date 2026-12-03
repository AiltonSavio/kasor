import { isAddress } from "@solana/kit";
import { shareInFlight } from "./inFlight";

export type Capabilities = {
  pnftTable?: string;
  email: boolean;
  borrowing: boolean;
  legacy: boolean;
};

export const UNASKED: Capabilities = { email: false, borrowing: true, legacy: false };

export function parseCapabilities(body: unknown): Capabilities {
  const fields = body as {
    email?: unknown;
    borrowing?: unknown;
    legacy?: unknown;
    pnftTable?: unknown;
  } | null;
  return {
    email: fields?.email === true,
    borrowing: fields?.borrowing !== false,
    legacy: fields?.legacy === true,
    ...(typeof fields?.pnftTable === "string" && isAddress(fields.pnftTable)
      ? { pnftTable: fields.pnftTable }
      : {}),
  };
}

export async function fetchCapabilities(fetchFn: typeof fetch = fetch): Promise<Capabilities> {
  try {
    const res = await fetchFn("/api/attest/capabilities", { cache: "no-store" });
    return res.ok ? parseCapabilities(await res.json()) : UNASKED;
  } catch {
    return UNASKED;
  }
}

const askingLegacy = new Map<string, Promise<boolean>>();

export function fetchLegacyLending(fetchFn: typeof fetch = fetch): Promise<boolean> {
  return shareInFlight(askingLegacy, "legacy", async () => (await fetchCapabilities(fetchFn)).legacy);
}
