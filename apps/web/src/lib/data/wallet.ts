"use client";

import type { Address } from "@solana/kit";
import { queryOptions, skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { withRetries } from "../rpcRetry";
import { SHOWN_FOR, walletRead } from "./client";
import { shownFromSavedCopy } from "./savedVisit";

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

/**
 * A balance as screens use it. `amount` is read on this visit: what an action decides on. `saved` is the last visit's,
 * from the device, while this visit's read is on its way: shown, marked as refreshing, never decided on.
 */
function useBalance<T>(options: ReturnType<typeof balanceRead<T>>, active = true) {
  const client = useQueryClient();
  const read = useQuery({ ...options, enabled: active });
  const saved = read.data !== undefined && shownFromSavedCopy(client, options.queryKey);
  return {
    amount: saved ? undefined : read.data,
    saved: saved ? read.data : undefined,
    failed: read.isError,
    refetch: read.refetch,
  };
}

/** The wallet's USDC. `failed` is set while the last read failed, with the held amount still shown. */
export function useUsdcBalance(address: string | undefined, active = true) {
  const { amount, saved, failed } = useBalance(usdcRead(address), active);
  return { balance: amount, saved, failed };
}

export function useSol(address: string | undefined, active = true) {
  const { amount, saved, failed } = useBalance(solRead(address), active);
  return { sol: amount, saved, failed };
}

export function useClaimBalance(address: string | undefined) {
  const { amount, saved, failed, refetch } = useBalance(claimRead(address));
  return { claim: amount, saved, failed, refresh: async () => void (await refetch()) };
}
