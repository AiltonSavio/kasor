import { redirect } from "next/navigation";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { HOME } from "@/lib/routes";

/** A prediction market screen (a market, the positions, a bet) on a network that hides them sends the Player home. */
export function awayFromHiddenPredictions(): void {
  if (networkHides(NETWORK, "predictions")) redirect(HOME);
}
