import { decodePmMarket, PM_AMM_PROGRAM_ADDRESS, type PmMarket } from "@kasor/sdk";
import { address } from "@solana/kit";
import { fromBase64, rpc } from "../chain";
import type { PmSide } from "./market";

export type SwapAsk = { market: string; side: PmSide; minOutput: string };

export async function readPmMarket(market: string): Promise<PmMarket> {
  const at = address(market);
  const { value } = await rpc.getAccountInfo(at, { commitment: "confirmed", encoding: "base64" }).send();
  if (!value || value.owner !== PM_AMM_PROGRAM_ADDRESS)
    throw new Error("The market could not be read. Try again in a moment.");
  return decodePmMarket(at, fromBase64(value.data[0]));
}
