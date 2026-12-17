import { isAddress } from "@solana/kit";
import { cache } from "react";
import { type Published, pageApi } from "@/lib/tokenPack/community";
import { originServer } from "../host";
import type { ClaimedPage } from "./claimed";

async function ask(query: string): Promise<Response> {
  const request = new Request(`http://origin${pageApi}?${query}`, { cache: "no-store" });
  const origin = originServer();
  return origin ? origin.fetch(request) : (await import("../checkout/runtime")).handleCheckout(request);
}
async function read<T>(query: string): Promise<T | undefined> {
  const response = await ask(query);
  if (response.ok) return response.json();
  if (response.status >= 500) throw new Error("Token page temporarily unavailable");
}
/** Every published page's token and figures; throws when the server that keeps the pages doesn't answer. */
export async function claimedPages(): Promise<ClaimedPage[]> {
  const response = await ask("claimed=1");
  if (!response.ok) throw new Error(`The pages answered ${response.status}`);
  return ((await response.json()) as { tokens: ClaimedPage[] }).tokens;
}
export const resolveLink = cache(async (id: string) => {
  if (/^[a-f0-9]{32}$/.test(id)) return (await read<{ mint: string }>(`resolve=${id}`))?.mint;
});
export const canonicalPage = cache(async (mint: string) => {
  if (isAddress(mint)) return read<Published>(`mint=${mint}`);
});
export const publishedPage = cache(async (id: string) => {
  if (/^[a-f0-9]{32}$/.test(id)) return read<Published>(`id=${id}`);
});
