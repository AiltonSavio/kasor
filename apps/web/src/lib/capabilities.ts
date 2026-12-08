import { isAddress } from "@solana/kit";
import { shareInFlight } from "./inFlight";

export type Capabilities = {
  pnftTable?: string;
  /** Our compressed table, which a compressed Settle or Reclaim needs to fit: named while it is usable. */
  compressedTable?: string;
  email: boolean;
  borrowing: boolean;
  legacy: boolean;
  /** The server lends against compressed Cards. */
  compressed: boolean;
};

export const UNASKED: Capabilities = { email: false, borrowing: true, legacy: false, compressed: false };

export function parseCapabilities(body: unknown): Capabilities {
  const fields = body as {
    email?: unknown;
    borrowing?: unknown;
    legacy?: unknown;
    compressed?: unknown;
    pnftTable?: unknown;
    compressedTable?: unknown;
  } | null;
  return {
    email: fields?.email === true,
    borrowing: fields?.borrowing !== false,
    legacy: fields?.legacy === true,
    compressed: fields?.compressed === true,
    ...(typeof fields?.pnftTable === "string" && isAddress(fields.pnftTable)
      ? { pnftTable: fields.pnftTable }
      : {}),
    ...(typeof fields?.compressedTable === "string" && isAddress(fields.compressedTable)
      ? { compressedTable: fields.compressedTable }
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

const askingCompressed = new Map<string, Promise<boolean>>();

/** Whether the server lends against compressed Cards now, one question shared by every caller in flight. */
export function fetchCompressedLending(fetchFn: typeof fetch = fetch): Promise<boolean> {
  return shareInFlight(
    askingCompressed,
    "compressed",
    async () => (await fetchCapabilities(fetchFn)).compressed,
  );
}
