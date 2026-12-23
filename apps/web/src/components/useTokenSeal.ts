import { useQuery } from "@tanstack/react-query";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import type { PackMark } from "@/lib/pouchFace";
import { tokenSeal } from "@/lib/tokenMedallion";

/** A token's mark on a Pack; Kasor's for none. `settled`: the token was read, or cannot be, so the mark stays. */
export function useTokenSeal(mint: string | undefined): { seal: PackMark; settled: boolean } {
  const { data, isPending } = useQuery({ ...mintIdentityRead(mint ?? ""), enabled: mint !== undefined });
  return {
    seal: tokenSeal(mint === undefined ? undefined : data),
    settled: mint === undefined || !isPending,
  };
}
