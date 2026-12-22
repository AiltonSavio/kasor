import { address } from "@solana/kit";
import type { getSetMysteryPoolInstruction } from "../src";

type Settings = Parameters<typeof getSetMysteryPoolInstruction>[0]["settings"];

/** An existing pool's settings with only the named ones changed, or nothing when they already hold. */
export function changedPoolSettings(
  settings: Settings,
  { SERVER, LARGEST_USDC }: Record<string, string | undefined>,
): Settings | undefined {
  const server = SERVER ? address(SERVER) : settings.parties.server;
  const largestPrice = LARGEST_USDC ? BigInt(LARGEST_USDC) * 1_000_000n : settings.largestPrice;
  if (server === settings.parties.server && largestPrice === settings.largestPrice) return;
  return { ...settings, parties: { ...settings.parties, server }, largestPrice };
}
