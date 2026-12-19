import { type QueryClient, queryOptions, skipToken, useQuery } from "@tanstack/react-query";
import { toBase64 } from "../base64";
import { NETWORK } from "../config";
import { previewPictureUrl } from "../linkPreview";
import type { Owned, Published, Totals, Unpayable } from "../tokenPack/community";
import { pageApi, type Source } from "../tokenPack/community";
import type { AccessRefusal, SquadsProof } from "../tokenPack/control";
import type { AppWallet } from "../wallet/types";
import { answering } from "../wallet/wait";
import { SHOWN_FOR, walletRead } from "./client";
import { localKey, rememberPages } from "./creatorPages";

async function request<T>(input: unknown): Promise<T> {
  const response = await fetch(pageApi, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  const data = await response.json();
  if (response.status === 403 && data.verified === false) return data;
  if (!response.ok) throw new Error(data.error ?? "Could not load the token details.");
  return data;
}
export const countVisit = (visit: string, source: Source) => request({ visit, source });

export async function signedAction<T>(
  wallet: AppWallet,
  input: { action: string; id?: string; [key: string]: unknown },
): Promise<T> {
  const sign = answering(wallet).signMessage;
  if (!sign) throw new Error("Connect a wallet that can sign messages.");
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
  const signature = toBase64(await sign(encoder.encode(message)));
  return request<T>({ ...ask, message, signature });
}

/** A page this wallet saved: the mint it names, and whether Players see it now. */
export type SavedPage = {
  id: string;
  title: string;
  mint: string;
  live: boolean;
  stats?: Pick<Totals, "visits" | "packs" | "buyers" | "volume" | "earned">;
  owned?: Owned;
  published?: Published;
  /** Set while the published page's token cannot pay for its cheapest Pack. */
  unpayable?: Unpayable;
};
/**
 * `paid` is what Kasor has paid this wallet of its share so far, and `owed` what it still owes, both in USDC base units
 * and both by the operator's record.
 */
export type PageList = { pages: SavedPage[]; paid?: string; owed?: string };
const communityKey = (address: string, action: string, ...details: unknown[]) =>
  walletRead(address, "community", action, ...details);
/** Where a wallet's saved pages are kept once it signed for them. */
export const pageListKey = (address: string) => communityKey(address, "list", NETWORK);
export const publishedListKey = (address: string) => communityKey(address, "published", NETWORK);
function holdList(client: QueryClient, address: string, pages: SavedPage[]) {
  const key = pageListKey(address);
  client.setQueryDefaults(key, { gcTime: Infinity });
  client.setQueryData(key, { pages });
  rememberPages(address, pages.length > 0);
}
function signedList(wallet: AppWallet | undefined) {
  return queryOptions<PageList>({
    queryKey: pageListKey(wallet?.address ?? ""),
    queryFn: wallet
      ? async () => {
          const result = await signedAction<PageList>(wallet, { action: "list", includeDrafts: true });
          rememberPages(wallet.address, result.pages.length > 0);
          return result;
        }
      : skipToken,
    retry: false,
    gcTime: Infinity,
    staleTime: SHOWN_FOR.creatorPages,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
export function usePageList(address: string | undefined) {
  return useQuery<PageList>({ queryKey: pageListKey(address ?? ""), queryFn: skipToken, gcTime: Infinity })
    .data?.pages;
}
/** A wallet's published pages, what Kasor paid and owes it: public, so read without a signature. */
export function publishedListRead(address: string) {
  return queryOptions({
    queryKey: publishedListKey(address),
    queryFn: async ({ signal }): Promise<PageList> => {
      const response = await fetch(`${pageApi}?publishedBy=${encodeURIComponent(address)}`, {
        signal,
        cache: "no-store",
      });
      if (!response.ok) throw Error("Couldn't load published tokens.");
      const result: PageList = await response.json();
      if (result.pages.length) rememberPages(address, true);
      return result;
    },
    staleTime: 0,
    retry: false,
  });
}
/**
 * A wallet's pages as far as it has proved it holds them. The published ones, with what Kasor has paid and owes, are
 * read without a signature. Drafts are private: `showDrafts` signs for them, and nothing here signs on its own.
 */
export function useCreatorLists(wallet: AppWallet | undefined, fixture: boolean) {
  const address = wallet?.address ?? "";
  const published = useQuery({ ...publishedListRead(address), enabled: !!wallet && !fixture });
  const signed = useQuery({ ...signedList(wallet), enabled: false });
  const held = signed.data?.pages;
  const live = published.data?.pages ?? [];
  const pages =
    held?.map((row) => {
      const current = live.find((p) => p.id === row.id);
      return current
        ? {
            ...row,
            live: true,
            stats: current.stats,
            published: current.published,
            unpayable: current.unpayable,
          }
        : row;
    }) ?? live;
  return {
    pages,
    paid: BigInt(published.data?.paid ?? 0),
    owed: BigInt(published.data?.owed ?? 0),
    held: !!held,
    /** Every page this wallet may see without signing is in `pages`. */
    read: !!held || published.isSuccess,
    asking: !held && signed.isFetching,
    failed: !held && signed.isError && !signed.isFetching,
    showDrafts: () => signed.refetch(),
    publicError: !held && published.isError && !published.isFetching,
    readAgain: () => published.refetch(),
  };
}

export type Access = "approved" | "failed" | AccessRefusal;
const isRefusal = (v: unknown): v is AccessRefusal =>
  typeof v === "object" && v !== null && typeof (v as AccessRefusal).words === "string";
/** What the entry says about an access check. */
export const accessWords = (access: Access | "checking" | "asking") =>
  access === "approved"
    ? "You can publish"
    : access === "asking"
      ? "Approve the request in your wallet to check access."
      : access === "checking"
        ? "Checking access…"
        : access === "failed"
          ? "Couldn't check access"
          : access.words;
/** The words a refusal the server gave no reason for shows. */
const NOT_OWNER: AccessRefusal = { reason: "not-controller", words: "This wallet doesn't own this token." };
const accessKey = (wallet: AppWallet, mint: string) =>
  walletRead(wallet.address, "creator-access", NETWORK, mint);
export function cachedAccess(client: QueryClient, wallet: AppWallet, mint: string): Access | undefined {
  const key = accessKey(wallet, mint);
  const current = client.getQueryData<Access>(key);
  if (current) return current;
  try {
    const value = JSON.parse(sessionStorage.getItem(JSON.stringify(key)) ?? "null");
    if (value === "approved" || value === "failed" || isRefusal(value)) return value;
  } catch {}
}
const designKey = (wallet: AppWallet, mint: string) => communityKey(wallet.address, "design", NETWORK, mint);
export function checkedDesign(client: QueryClient, wallet: AppWallet, mint: string) {
  return client.getQueryData<Owned | null>(designKey(wallet, mint)) ?? undefined;
}
type Decision = { verified: boolean; refusal?: AccessRefusal; design?: Owned; pages?: SavedPage[] };
const decided = (response: Decision): Access =>
  response.verified ? "approved" : isRefusal(response.refusal) ? response.refusal : NOT_OWNER;
async function unsignedDecision(wallet: AppWallet, mint: string): Promise<Decision> {
  const r = await fetch(`${pageApi}?wallet=${wallet.address}&mint=${mint}`, { cache: "no-store" });
  if (!r.ok) throw Error();
  return r.json();
}
/**
 * Whether this wallet may edit the mint's page, as the server decides it for the address alone, with the published
 * design when it may. Nothing is signed: the server checks the signature when the page is saved or published.
 */
export async function publishedAccess(wallet: AppWallet, mint: string) {
  const response = await unsignedDecision(wallet, mint);
  if (typeof response.verified !== "boolean") throw Error();
  return { access: decided(response), design: response.design };
}
/** Whether checking this mint asks the wallet to sign: only a wallet already known to own it is checked without. */
export function signsForAccess(client: QueryClient, wallet: AppWallet, mint: string) {
  const previous = cachedAccess(client, wallet, mint);
  const signedPages = client.getQueryData<PageList>(pageListKey(wallet.address))?.pages;
  return !(
    (previous && previous !== "failed") ||
    signedPages?.some((page) => page.mint === mint && page.owned)
  );
}
export function checkAccess(
  client: QueryClient,
  wallet: AppWallet,
  mint: string,
  retry = false,
): Promise<Access> {
  const queryKey = accessKey(wallet, mint);
  const previous = cachedAccess(client, wallet, mint);
  if (previous === "failed" && !retry) return Promise.resolve(previous);
  return client.fetchQuery<Access>({
    queryKey,
    retry: false,
    gcTime: Infinity,
    networkMode: "always",
    staleTime: 0,
    queryFn: async () => {
      let result: Access = "failed";
      try {
        const signedPages = client.getQueryData<PageList>(pageListKey(wallet.address))?.pages;
        const response: Decision = !signsForAccess(client, wallet, mint)
          ? await unsignedDecision(wallet, mint)
          : await signedAction<Decision>(wallet, {
              action: "verify",
              mint,
              includeDrafts: true,
            });
        const owned = signedPages?.find((p) => p.id === response.design?.id)?.owned;
        client.setQueryData(
          designKey(wallet, mint),
          owned && owned.revision === response.design?.revision ? owned : (response.design ?? null),
        );
        if (Array.isArray(response.pages)) {
          holdList(client, wallet.address, response.pages);
        }
        if (typeof response.verified === "boolean") result = decided(response);
      } catch {}
      remember(queryKey, result);
      return result;
    },
  });
}
function remember(key: readonly unknown[], access: Access) {
  try {
    sessionStorage.setItem(JSON.stringify(key), JSON.stringify(access));
  } catch {}
}

/**
 * Hands the server the transaction in which the token's Squads vault named this wallet with its memo. A refusal says
 * why (not found yet, another wallet named, no memo); a transport failure throws.
 */
export async function delegateWithSquads(
  client: QueryClient,
  wallet: AppWallet,
  mint: string,
  squads: SquadsProof,
): Promise<Access> {
  const response = await signedAction<{ verified?: boolean; refusal?: AccessRefusal; error?: string }>(
    wallet,
    {
      action: "verify",
      mint,
      squads,
    },
  );
  const result: Access = response.verified
    ? "approved"
    : isRefusal(response.refusal)
      ? response.refusal
      : { ...NOT_OWNER, words: response.error ?? NOT_OWNER.words };
  client.setQueryData(accessKey(wallet, mint), result);
  remember(accessKey(wallet, mint), result);
  return result;
}

export async function creatorRequest<T>(
  client: QueryClient,
  wallet: AppWallet,
  input: Parameters<typeof signedAction>[1],
): Promise<T> {
  const { action, id, from, to } = input;
  if (action === "list" && input.includeDrafts === true) {
    const held = client.getQueryData<PageList>(pageListKey(wallet.address));
    return (held ?? (await client.fetchQuery(signedList(wallet)))) as T;
  }
  if (action === "read" || action === "report" || action === "list") {
    const queryKey = communityKey(wallet.address, action, id, from, to);
    const response = await client.fetchQuery(
      queryOptions({
        queryKey,
        queryFn: () => signedAction<T>(wallet, input),
        retry: false,
        staleTime: 0,
        gcTime: 0,
      }),
    );
    if (action === "list") rememberPages(wallet.address, (response as PageList).pages.length > 0);
    return response;
  }
  if (action !== "save" && action !== "publish" && action !== "unpublish")
    return signedAction<T>(wallet, input);
  const { pages, ...page } = await signedAction<Owned & PageList>(wallet, { ...input, includeDrafts: true });
  holdList(client, wallet.address, pages);
  if (action === "publish") void warmPictures(page);
  if (action !== "save") {
    await client.invalidateQueries({ queryKey: publicKey(page.draft.mint) });
    await client.invalidateQueries({ queryKey: publishedListKey(wallet.address) });
  }
  return page as T;
}

/** The most of a page's Packs whose pictures a publish draws: each draw counts in the link previews' one CoinGecko limit. */
const WARMED_PICTURES = 4;

/**
 * Asks once for the link picture of each of a newly published page's first Packs, one after another. The edge keeps each
 * where the owner is, the likeliest first to share it, so that share has its picture at once. A plain link's picture
 * names the Pack it draws, so on a page of up to four Packs it is one of these.
 */
async function warmPictures(page: Published) {
  for (const code of page.draft.packs.slice(0, WARMED_PICTURES)) {
    try {
      const picture = await fetch(previewPictureUrl(page.draft.mint, page, { code }), { priority: "low" });
      // Read to the end: the edge keeps the picture while it is being sent.
      await picture.arrayBuffer();
    } catch {
      // A picture not drawn now is drawn by the first chat app that asks.
    }
  }
}

const publicKey = (mint: string) => ["public-page", NETWORK, mint] as const;
export function publicPageRead(mint: string) {
  return queryOptions({
    queryKey: publicKey(mint),
    gcTime: 0,
    staleTime: SHOWN_FOR.publicPage,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      try {
        const response = await fetch(`${pageApi}?mint=${encodeURIComponent(mint)}`, {
          signal,
          cache: "no-store",
        });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Could not refresh the token design (${response.status}).`);
        const page: Published | null = await response.json();
        return page?.draft.mint === mint ? page : null;
      } catch (error) {
        if (!signal?.aborted) console.warn("Could not refresh the token design:", error);
        throw error;
      }
    },
  });
}

export function usePublicPage(mint: string) {
  return useQuery(publicPageRead(mint));
}

export function localDrafts(address: string): Owned[] {
  try {
    const pages: Owned[] = JSON.parse(localStorage.getItem(localKey(address)) ?? "[]");
    return pages.filter((p) => p.id === `local-${p.draft.mint}` && Array.isArray(p.draft.packs) && !p.live);
  } catch {
    return [];
  }
}
export function saveLocalDraft(address: string, draft: Owned["draft"]) {
  const page = { draft, id: `local-${draft.mint}`, revision: 0, live: false };
  localStorage.setItem(
    localKey(address),
    JSON.stringify([page, ...localDrafts(address).filter((p) => p.id !== page.id)]),
  );
  window.dispatchEvent(new Event("creator-pages"));
  return page;
}
export function clearPublishedDraft(address: string, local: Owned) {
  try {
    const remaining = localDrafts(address).filter(
      (p) => p.id !== local.id || JSON.stringify(p.draft) !== JSON.stringify(local.draft),
    );
    localStorage.setItem(localKey(address), JSON.stringify(remaining));
    window.dispatchEvent(new Event("creator-pages"));
  } catch {}
}
