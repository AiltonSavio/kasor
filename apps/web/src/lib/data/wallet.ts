"use client";

import type { Address } from "@solana/kit";
import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { withRetries } from "../rpcRetry";
import { SHOWN_FOR, walletRead } from "./client";

const chain = () => import("../chain");

/** One of a wallet's balances, under the wallet's key. With no address it asks for nothing. */
const balanceRead = <T>(address: string | undefined, name: string, read: (owner: Address) => Promise<T>) =>
  queryOptions({
    queryKey: walletRead(address ?? "", name),
    queryFn: address ? () => read(address as Address) : skipToken,
    staleTime: SHOWN_FOR.balance,
  });

export const usdcRead = (address: string | undefined) =>
  balanceRead(address, "usdc", async (owner) => {
    const { usdcBalance } = await chain();
    return withRetries(() => usdcBalance(owner));
  });

export const solRead = (address: string | undefined) =>
  balanceRead(address, "sol", async (owner) => {
    const { solBalance } = await chain();
    return withRetries(() => solBalance(owner));
  });

/** What the wallet holds to claim from a Loan's sale. */
export const claimRead = (address: string | undefined) =>
  balanceRead(address, "claim", async (owner) => (await import("../claimRead")).readClaimBalance(owner));

/** The wallet's USDC. `failed` is set while the last read failed, with the held amount still shown. */
export function useUsdcBalance(address: string | undefined, active = true) {
  const read = useQuery({ ...usdcRead(address), enabled: active });
  return { balance: read.data, failed: read.isError };
}

export function useSol(address: string | undefined, active = true) {
  const read = useQuery({ ...solRead(address), enabled: active });
  return { sol: read.data, failed: read.isError };
}

export function useClaimBalance(address: string | undefined) {
  const read = useQuery(claimRead(address));
  return { claim: read.data, failed: read.isError, refresh: async () => void (await read.refetch()) };
}
