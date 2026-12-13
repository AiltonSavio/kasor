"use client";

import { useQuery } from "@tanstack/react-query";
import type { DepositQuote } from "@/lib/checkout/session";
import { cardOriginsRead, checkoutDepositRead, tokenCheckoutRead } from "@/lib/data/checkout";
import { publicPageRead } from "@/lib/data/community";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import type { BoughtFrom } from "@/lib/lendingOn";
import { useViewer } from "../useViewer";

/** Where a Card was bought, as its screen shows it and as `lendingOn` reads it. */
export type CardOriginView = {
  /** The token it was bought for, once its name is read. */
  token?: { mint: string; symbol: string; image?: string };
  from: BoughtFrom;
  /** What the Card's Buyback Price is worth in the token, when the token has a price. */
  worth?: DepositQuote;
  /** `from` is final: read, or its reads failed (then it stays unknown and lending stays off). */
  settled: boolean;
};

/**
 * Where a Card came from: the checkout in the address (`?session=`) when it is this Card's, else the wallet's list of
 * where its Cards were bought, which the checkout server keeps, so the Card remembers its token page on any device.
 * A Card the list does not name was bought on Kasor's own Packs.
 */
export function useCardOrigin(
  card: string,
  session: string | undefined,
  buyback: bigint | undefined,
): CardOriginView {
  const viewer = useViewer();
  const inAddress = useQuery({ ...tokenCheckoutRead(session), refetchInterval: false });
  const addressed = inAddress.data;
  // A checkout in the address that delivered another Card says nothing about this one.
  const ours = addressed !== undefined && (addressed.card === undefined || addressed.card.address === card);
  const useList = session === undefined || inAddress.isError || (addressed !== undefined && !ours);
  const list = useQuery({ ...cardOriginsRead(viewer), enabled: useList });
  const listed = list.data?.find((o) => o.card === card);
  const found =
    !useList && addressed
      ? { session: addressed.id, token: addressed.destination, fromPage: addressed.source !== "direct" }
      : listed && { session: listed.session, token: listed.token, fromPage: listed.page !== null };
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
    : useList && list.isSuccess
      ? "kasor"
      : undefined;
  return {
    token:
      mint && identity?.mint === mint ? { mint, symbol: identity.symbol, image: identity.image } : undefined,
    from,
    worth: worth && worth.mint === mint && worth.amount !== "0" ? worth : undefined,
    settled: from !== undefined || list.isError || page.isError,
  };
}
