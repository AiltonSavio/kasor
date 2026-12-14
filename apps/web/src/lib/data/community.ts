import { type QueryClient, queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { toBase64 } from "../base64";
import { NETWORK } from "../config";
import type { Owned, Published } from "../tokenPack/community";
import { pageApi, type Source } from "../tokenPack/community";
import type { AppWallet } from "../wallet/types";
import { SHOWN_FOR, walletRead } from "./client";

async function request<T>(input: unknown): Promise<T> {
  const response = await fetch(pageApi, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Could not load this page.");
  return data;
}
export const countVisit = (visit: string, source: Source) => request({ visit, source });

export async function signedAction<T>(
  wallet: AppWallet,
  input: { action: string; id?: string; [key: string]: unknown },
): Promise<T> {
  if (!wallet.signMessage) throw new Error("Connect a wallet that can sign messages.");
  const payload = JSON.stringify(input);
  const ask = { wallet: wallet.address, payload };
  const { message } = await request<{ message: string }>(ask);
  const encoder = new TextEncoder();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(payload)));
  const hex = Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
  const lines = message.split("\n");
  const mint = input.mint ?? (input.draft as { mint?: string } | undefined)?.mint;
  if (
    (mint !== undefined && lines[7] !== mint) ||
    lines.length !== 10 ||
    lines[0] !== "Kasor Token Pack v2" ||
    lines[1] !== window.location.origin ||
    lines[2] !== NETWORK ||
    lines[3] !== wallet.address ||
    lines[4] !== input.action ||
    lines[5] !== (input.id ?? "new") ||
    lines[6] !== hex
  )
    throw new Error("The request changed. Try again.");
  const signature = toBase64(await wallet.signMessage(encoder.encode(message)));
  return request<T>({ ...ask, message, signature });
}

/** A page this wallet saved: the mint it names, and whether Players see it now. */
export type SavedPage = { id: string; title: string; mint: string; live: boolean };
type PageList = { pages: SavedPage[] };
const communityKey = (address: string, action: string, ...details: unknown[]) =>
  walletRead(address, "community", action, ...details);
/** Where a wallet's saved pages are kept once it signed for them. */
export const pageListKey = (address: string) => communityKey(address, "list");
export function usePageList(address: string | undefined) {
  return useQuery<PageList>({
    queryKey: pageListKey(address ?? ""),
    queryFn: skipToken,
    enabled: false,
    retry: false,
    gcTime: 0,
  }).data?.pages;
}

/** Only a user gesture can request a signature. No background refetch or automatic retry. */
export async function creatorRequest<T>(
  client: QueryClient,
  wallet: AppWallet,
  input: Parameters<typeof signedAction>[1],
): Promise<T> {
  const { action, id, from, to } = input;
  if (action === "read" || action === "report" || action === "list") {
    const queryKey =
      action === "list"
        ? communityKey(wallet.address, action)
        : communityKey(wallet.address, action, id, from, to);
    return client.fetchQuery(
      queryOptions({
        queryKey,
        queryFn: () => signedAction<T>(wallet, input),
        retry: false,
        staleTime: 0,
        gcTime: 0,
      }),
    );
  }
  const result = await signedAction<T>(wallet, input);
  if (action === "save" || action === "publish" || action === "unpublish") {
    const page = result as Owned;
    if (action !== "save") await client.invalidateQueries({ queryKey: publicKey(page.draft.mint) });
    client.setQueryData<PageList>(
      pageListKey(wallet.address),
      (list) =>
        list && {
          pages: [
            { id: page.id, title: page.draft.title, mint: page.draft.mint, live: page.live },
            ...list.pages.filter((p) => p.id !== page.id),
          ],
        },
    );
  }
  return result;
}

const publicKey = (mint: string) => ["public-page", NETWORK, mint] as const;
export function publicPageRead(mint: string) {
  return queryOptions({
    queryKey: publicKey(mint),
    gcTime: 0,
    staleTime: SHOWN_FOR.publicPage,
    retry: false,
    refetchOnWindowFocus: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch(`${pageApi}?mint=${encodeURIComponent(mint)}`, {
        signal,
        cache: "no-store",
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error("Could not refresh the community page.");
      const page: Published = await response.json();
      return page.draft.mint === mint ? page : null;
    },
  });
}

export function usePublicPage(mint: string) {
  return useQuery(publicPageRead(mint));
}
