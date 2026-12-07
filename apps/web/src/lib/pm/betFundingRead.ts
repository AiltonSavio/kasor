import { address } from "@solana/kit";
import { readLimits } from "../chain";
import { loadYours } from "../useYours";

/** The Player's Cards and the lending limits, read together. Loaded only when a Card could be chosen to pay for a bet. */
export async function readBetFunding(player: string) {
  const [yours, read] = await Promise.all([loadYours(address(player)), readLimits()]);
  return { yours, limits: read.limits };
}
