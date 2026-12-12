"use client";

import { queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import type { ClosedSides, HeldPosition, Holding } from "../pm/holdings";
import type { Position } from "../pm/position";
import { type PositionRead, readPmPosition } from "../pm/positionRead";
import { builder } from "../pm/settings";
import { SHOWN_FOR, walletRead } from "./client";

export type WalletHoldings = {
  owner: string;
  /** Every side the wallet holds, a Loan's bets included: the Predictions screen's positions. */
  held: HeldPosition[];
  /** The sides no Loan of this browser bought: what a Loan's screen shows beside its own bet. */
  unlinked: Holding[];
  closed: ClosedSides;
  failed?: boolean;
};

/** The wallet's prediction shares on our markets. */
export const walletHoldingsRead = (owner: string | undefined) =>
  queryOptions({
    queryKey: walletRead(owner ?? "", "pm-holdings"),
    queryFn:
      owner && builder
        ? async (): Promise<WalletHoldings> => {
            const { readWalletHoldings } = await import("../pm/walletHoldings");
            return readWalletHoldings(owner, builder as string);
          }
        : skipToken,
    staleTime: SHOWN_FOR.holdings,
    refetchInterval: SHOWN_FOR.holdings,
  });

/** The holdings, or a failed read's empty answer when none is held. Undefined while read, and with no wallet. */
export function useWalletHoldings(owner: string | undefined): WalletHoldings | undefined {
  const read = useQuery(walletHoldingsRead(owner));
  if (!owner) return undefined;
  // A preview without a creator has World positions but no on-chain shares to wait for.
  if (!builder) return { owner, held: [], unlinked: [], closed: {} };
  return (
    read.data ?? (read.isError ? { owner, held: [], unlinked: [], closed: {}, failed: true } : undefined)
  );
}

/** One side the wallet holds: its market and how many shares, read from Solana. */
export const pmPositionRead = ({ market, owner, side }: Pick<Position, "market" | "owner" | "side">) =>
  queryOptions({
    queryKey: walletRead(owner, "pm-position", market, side),
    queryFn: (): Promise<PositionRead> => readPmPosition({ market, owner, side }),
    staleTime: SHOWN_FOR.position,
    refetchInterval: SHOWN_FOR.position,
  });
