import { isAddress } from "@solana/kit";
import { shareInFlight } from "./inFlight";

/** What the Attestor's server offers; the ticket shows only what is switched on. */
export type Capabilities = {
  /** The address of the pNFT lookup table the server compresses a Draw with; absent when pNFT loans are off. One setting, here. */
  pnftTable?: string;
  email: boolean;
  /** False when the server says borrowing is switched off; an older server that does not say reads as true. */
  borrowing: boolean;
  /** True only when the server would sign a Draw against a legacy NFT Card now; an older server that does not say reads as false. */
  legacy: boolean;
};

/** What a client assumes about a server it could not ask: borrowing as before, no legacy NFT lending. */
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

/** `GET /api/attest/capabilities`. Anything but a clear yes reads as no: no store, no field. */
export async function fetchCapabilities(fetchFn: typeof fetch = fetch): Promise<Capabilities> {
  try {
    const res = await fetchFn("/api/attest/capabilities", { cache: "no-store" });
    return res.ok ? parseCapabilities(await res.json()) : UNASKED;
  } catch {
    return UNASKED;
  }
}

const askingLegacy = new Map<string, Promise<boolean>>();

/** Whether new Draws against legacy NFT Cards are open now. Asks share one request; a server that cannot be asked reads as no. */
export function fetchLegacyLending(fetchFn: typeof fetch = fetch): Promise<boolean> {
  return shareInFlight(askingLegacy, "legacy", async () => (await fetchCapabilities(fetchFn)).legacy);
}
