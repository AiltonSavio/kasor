"use client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useReducer } from "react";
import { useWallet } from "@/components/WalletContext";
import { NETWORK } from "../config";
import { gamesFor, type ModePolicy, modePolicy } from "../games/availability";
import { roomPath } from "../routes";
import { SHOWN_FOR } from "./client";
import { publicPageRead } from "./community";
import { packPagesRead, splitPricesRead } from "./packPages";
import { usePackList } from "./packs";
import { roomRead, roomsOpenRead } from "./rooms";

function useExpired(updatedAt: number, windowMs: number, ages: boolean) {
  const [, check] = useReducer((n: number) => n + 1, 0);
  const deadline = updatedAt + 2 * windowMs;
  const expired = ages && Date.now() >= deadline;
  useEffect(() => {
    if (!updatedAt || expired) return;
    const timer = setTimeout(check, Math.max(0, deadline - Date.now()) + 1);
    return () => clearTimeout(timer);
  }, [updatedAt, deadline, expired]);
  return expired;
}

export function useGames(
  mint: string,
  selected: string,
  { policy, stale = false, ages = true }: { policy?: ModePolicy; stale?: boolean; ages?: boolean } = {},
) {
  const rooms = useQuery({ ...roomsOpenRead(), enabled: NETWORK === "devnet" && !policy });
  const { wallet } = useWallet();
  // A Battle already paid for goes on while no new one is taken, so its Player keeps a way back to it.
  const kept = useQuery({
    ...roomRead(selected, null, wallet?.address, null, "battle"),
    enabled: !!wallet && !!selected && rooms.data?.open === true && rooms.data.battles === false,
    refetchInterval: SHOWN_FOR.packs,
  });
  const returning = !!wallet && rooms.data?.battles === false && !!kept.data?.room?.mine;
  const catalog = usePackList(undefined, { live: true });
  const catalogExpired = useExpired(catalog.dataUpdatedAt, SHOWN_FOR.packs, ages);
  const design = useQuery({
    ...publicPageRead(mint),
    staleTime: SHOWN_FOR.splitPrices,
    refetchInterval: SHOWN_FOR.splitPrices,
  });
  const designExpired = useExpired(design.dataUpdatedAt, SHOWN_FOR.splitPrices, ages);
  const page = design.isError ? "failed" : designExpired ? undefined : design.data;
  const listed = catalog.packs?.some((p) => p.code === selected);
  const pulls = useInfiniteQuery({ ...packPagesRead(selected, "pulls"), enabled: !!listed });
  const prices = useQuery({
    ...splitPricesRead(listed ? selected : undefined),
    refetchInterval: SHOWN_FOR.splitPrices,
  });
  const pricesExpired = useExpired(prices.dataUpdatedAt, SHOWN_FOR.splitPrices, ages);
  // A server that opens no Split still quotes its prices, so the card shows what a seat would cost.
  const splits = prices.data?.open === false ? ({ split: "paused" } as const) : {};
  return {
    design,
    catalog,
    pulls,
    prices,
    games: gamesFor({
      network: NETWORK,
      mint,
      selected,
      page,
      catalog: catalog.packs ?? [],
      stale: stale || catalog.stale || catalogExpired,
      questions: prices.isError ? "failed" : pricesExpired ? undefined : prices.data?.questions,
      policy: {
        ...(policy ??
          (rooms.data?.open && !rooms.isError
            ? {
                ...modePolicy,
                room: { state: "available", href: roomPath(mint, selected) },
                ...(rooms.data.battles || returning
                  ? {
                      battle: {
                        state: "available",
                        href: roomPath(mint, selected, undefined, "battle"),
                        returning,
                      },
                    }
                  : {}),
              }
            : modePolicy)),
        ...splits,
      },
    }),
  };
}
