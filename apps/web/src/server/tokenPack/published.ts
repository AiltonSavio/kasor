import { isAddress } from "@solana/kit";
import { cache } from "react";
import { type Published, pageApi } from "@/lib/tokenPack/community";
import { originServer } from "../host";

async function read<T>(query: string): Promise<T | undefined> {
  const request = new Request(`http://origin${pageApi}?${query}`, { cache: "no-store" });
  const origin = originServer();
  const response = origin
    ? await origin.fetch(request)
    : await (await import("../checkout/runtime")).handleCheckout(request);
  if (response.ok) return response.json();
}
export const resolveLink = cache(async (id: string) => {
  if (/^[a-f0-9]{32}$/.test(id)) return (await read<{ mint: string }>(`resolve=${id}`))?.mint;
});
export const canonicalPage = cache(async (mint: string) => {
  if (isAddress(mint)) return read<Published>(`mint=${mint}`);
});
export const publishedPage = cache(async (id: string, social = false) => {
  if (/^[a-f0-9]{32}$/.test(id))
    return read<Published & { socialArt?: string }>(`id=${id}${social ? "&social=1" : ""}`);
});
