import { queryOptions } from "@tanstack/react-query";
import { SHOWN_FOR } from "./client";

export type TokenAppearance = { symbol?: string; name?: string; image?: string; fromMetadata?: true };

export async function readAppearance(mint: string, signal?: AbortSignal): Promise<TokenAppearance> {
  const response = await fetch(`/api/tokens/appearance?mint=${encodeURIComponent(mint)}`, { signal });
  if (!response.ok) throw new Error("Token details unavailable");
  return response.json();
}

export const appearanceRead = (mint: string) =>
  queryOptions({
    queryKey: ["token-appearance", mint],
    staleTime: SHOWN_FOR.tokenAppearance,
    retry: false,
    queryFn: ({ signal }) => readAppearance(mint, signal),
  });
