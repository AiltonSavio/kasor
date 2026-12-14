import { NETWORK, type Network } from "../config";
import type { Deposit, RehearsedSwap } from "./session";

const mode = { devnet: "rehearsed", mainnet: "live" } as const satisfies Record<
  Network,
  "live" | "rehearsed"
>;
export const swapsOn = (network: Network) => mode[network] === "live";
export const rehearses = (network: Network = NETWORK) =>
  mode[NETWORK] === "rehearsed" && mode[network] === "rehearsed";

export function rehearsedSwap(network: Network, deposit: Deposit | undefined): RehearsedSwap | undefined {
  if (!rehearses(network) || !deposit || !/^[1-9]\d*$/.test(deposit.amount)) return;
  const { mint, amount, decimals } = deposit;
  return { mint, amount, decimals, rehearsed: true };
}

export function depositOf(session: {
  swap?: Deposit | null;
  rehearsedSwap?: RehearsedSwap;
}): Deposit | undefined {
  const result =
    session.swap ??
    (session.rehearsedSwap?.rehearsed ? rehearsedSwap(NETWORK, session.rehearsedSwap) : undefined);
  if (!result) return;
  const { mint, amount, decimals } = result;
  return { mint, amount, decimals };
}
