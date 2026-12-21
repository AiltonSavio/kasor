import { queryOptions } from "@tanstack/react-query";
import type { Week } from "../games/board";
import { SHOWN_FOR } from "./client";

async function getBoard(): Promise<Week & { now: number }> {
  const response = await fetch("/api/games/board");
  if (!response.ok) throw new Error("Weekly board unavailable");
  return response.json();
}
export const boardRead = () =>
  queryOptions({
    queryKey: ["games", "board"],
    queryFn: getBoard,
    staleTime: SHOWN_FOR.board,
    refetchInterval: SHOWN_FOR.board,
  });
