import { queryOptions } from "@tanstack/react-query";
import { SHOWN_FOR } from "./client";

export const appearanceRead = (mint: string) =>
  queryOptions({
    queryKey: ["token-appearance", mint],
    staleTime: SHOWN_FOR.tokenAppearance,
    retry: false,
    queryFn: async ({ signal }): Promise<{ name?: string; image?: string }> => {
      const response = await fetch(`/api/tokens/appearance?mint=${encodeURIComponent(mint)}`, { signal });
      if (!response.ok) throw new Error("Token details unavailable");
      return response.json();
    },
  });
