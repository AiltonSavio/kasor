"use client";

import { useQuery } from "@tanstack/react-query";
import type { DepositQuote } from "@/lib/checkout/session";
import { cardOriginsRead, checkoutDepositRead, tokenCheckoutRead } from "@/lib/data/checkout";
import { publicPageRead } from "@/lib/data/community";
import { tokenPacksRead } from "@/lib/data/tokenPacks";
import type { CreatorActions } from "@/lib/tokenPack/community";
import { useWallet } from "../WalletContext";

/** The token page a Card was bought on, as its screen shows it. */
export type CardOrigin = {
  /** The token, once its name is read. */
  token?: { mint: string; symbol: string };
  /** The creator's page's switches: null with no creator's page, undefined while unknown. */
  page: CreatorActions | null | undefined;
  /** What the Card's Buyback Price is worth in the token, when the token has a price. */
  worth?: DepositQuote;
  /** Everything `lendingOn` needs is read: a screen may refuse Borrow on it. */
  known: boolean;
};

/**
 * Where a Card came from: the checkout in the address (`?session=`), else the wallet's own list of where its Cards
 * were bought, which the checkout server keeps, so the Card remembers its token page on any device.
 */
export function useCardOrigin(
  card: string,
  session: string | undefined,
  buyback: bigint | undefined,
): CardOrigin {
  const { wallet } = useWallet();
  const inAddress = useQuery({ ...tokenCheckoutRead(session), refetchInterval: false });
  const list = useQuery({ ...cardOriginsRead(wallet?.address), enabled: session === undefined });
  const listed = list.data?.find((o) => o.card === card);
  const found = session
    ? inAddress.data && {
        session,
        token: inAddress.data.destination,
        fromPage: inAddress.data.source !== "direct",
      }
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

  const looked = session ? !inAddress.isPending : !wallet || !list.isPending;
  const pageActions = !found?.fromPage
    ? null
    : page.isSuccess
      ? (page.data?.draft.actions ?? null)
      : undefined;
  return {
    token: mint && identity?.mint === mint ? { mint, symbol: identity.symbol } : undefined,
    page: looked ? pageActions : undefined,
    worth: worth && worth.mint === mint && worth.amount !== "0" ? worth : undefined,
    known: looked && (!found?.fromPage || !page.isPending),
  };
}
