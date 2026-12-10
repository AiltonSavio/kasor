"use client";

import { queryOptions, useQuery } from "@tanstack/react-query";
import type { BoardView } from "../packOrPump";
import { SHOWN_FOR } from "./client";

export async function getPackOrPump(): Promise<BoardView> {
  const res = await fetch("/api/pack-or-pump");
  if (!res.ok) throw new Error(`pack or pump answered ${res.status}`);
  const view = (await res.json()) as Partial<BoardView>;
  if (view.state === "unavailable") return { state: "unavailable" };
  if ((view.state === "loaded" || view.state === "stale") && view.coin && view.packs)
    return view as BoardView;
  throw new Error("pack or pump answered something else");
}

/** Pack or Pump's board, as its job last stored it. */
export const packOrPumpRead = () =>
  queryOptions({ queryKey: ["pack-or-pump"], queryFn: getPackOrPump, staleTime: SHOWN_FOR.packOrPump });

/** Undefined while read; a board that could not be read is unavailable. */
export function usePackOrPump(): BoardView | undefined {
  const read = useQuery(packOrPumpRead());
  return read.data ?? (read.isError ? { state: "unavailable" } : undefined);
}

/** The board, read only where it is shown. */
export function usePackOrPumpOn(shown: boolean): BoardView | undefined {
  const read = useQuery({ ...packOrPumpRead(), enabled: shown });
  return read.data ?? (read.isError ? { state: "unavailable" } : undefined);
}
