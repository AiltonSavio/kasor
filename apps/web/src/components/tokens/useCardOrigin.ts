"use client";

import { useQuery } from "@tanstack/react-query";
import type { CardPull, DepositQuote } from "@/lib/checkout/session";
import type { SoldToken } from "@/lib/checkout/soldSale";
import { checkoutDepositRead, tokenCheckoutRead } from "@/lib/data/checkout";
import { publicPageRead } from "@/lib/data/community";
import { cardOriginRead } from "@/lib/data/ribbon";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import type { BoughtFrom } from "@/lib/lendingOn";

/** Where a Card was bought, as its screen shows it and as `lendingOn` reads it. */
export type CardOriginView = {
  /** The token it was bought for, once its name is read. */
  token?: SoldToken;
  from: BoughtFrom;
  /** What the Card's Buyback Price is worth in the token, when the token has a price. */
  worth?: DepositQuote;
  /**
   * The Destination token's mint as soon as the Card's checkout is found, before its name is read: null when it was
   * bought for USDC or on Kasor's own Packs (or that cannot be read), undefined while that is being read.
   */
  destination: string | null | undefined;
  /** `from` is final: read, or its reads failed (then it stays unknown and lending stays off). */
  settled: boolean;
  /** The Pack it came from, as its checkout's record has it. */
  pull?: CardPull;
  /** The checkout the Card was bought through, from the address or the Card's record. */
  session?: string;
  /** Which checkout the Card was bought through is known: none, or `session`. */
  found: boolean;
};

/**
 * Where a Card came from: the checkout in the address (`?session=`) when it is this Card's, else the checkout server's
 * record of the Card (the read the ribbon shares), so the Card remembers its token page on any device and for any
 * viewer. A Card no checkout names was bought on Kasor's own Packs.
 */
export function useCardOrigin(
  card: string,
  session: string | undefined,
  buyback: bigint | undefined,
): CardOriginView {
  const inAddress = useQuery({ ...tokenCheckoutRead(session), refetchInterval: false });
  const addressed = inAddress.data;
  // A checkout in the address that delivered another Card says nothing about this one.
  const ours = addressed !== undefined && (addressed.card === undefined || addressed.card.address === card);
  const useRecord = session === undefined || inAddress.isError || (addressed !== undefined && !ours);
  const record = useQuery({ ...cardOriginRead(card), enabled: useRecord });
  const recorded = record.data ?? undefined;
  const found =
    !useRecord && addressed
      ? { session: addressed.id, token: addressed.destination, fromPage: addressed.source !== "direct" }
      : recorded && { session: recorded.session, token: recorded.token, fromPage: recorded.page !== null };
  const mint = found?.token ?? undefined;

  const identity = useQuery({
    ...tokenPacksRead(mint ?? ""),
    enabled: mint !== undefined,
    refetchInterval: false,
  }).data?.token;
  const page = useQuery({
    ...publicPageRead(mint ?? ""),
    enabled: mint !== undefined && found?.fromPage === true,
  });
  const worth = useQuery({
    ...checkoutDepositRead(found?.session ?? "", mint ? buyback : undefined),
    enabled: found !== undefined && mint !== undefined && buyback !== undefined,
  }).data;

  const from: BoughtFrom = found
    ? !found.fromPage
      ? null
      : page.isSuccess
        ? (page.data?.draft.actions ?? null)
        : undefined
    : useRecord && record.isSuccess
      ? "kasor"
      : undefined;
  const destination = found ? (found.token ?? null) : useRecord && !record.isPending ? null : undefined;
  return {
    destination,
    token:
      mint && identity?.mint === mint
        ? { mint, symbol: identity.symbol, name: identity.name, image: identity.image }
        : undefined,
    from,
    worth: worth && worth.mint === mint && worth.amount !== "0" ? worth : undefined,
    settled: from !== undefined || record.isError || page.isError,
    pull: recorded?.pull,
    session: found?.session,
    found: found !== undefined || !useRecord || record.isFetched || record.isError,
  };
}
