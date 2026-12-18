import { queryOptions } from "@tanstack/react-query";
import type { CreatorHoldings, VerdictsReport } from "@/server/tokenVerdicts";
import { playerCurrency } from "../localMoney";
import type { HeldTokens } from "../tokenPack/held";
import { SwapRefused } from "../tokenSwap";
import { SHOWN_FOR, walletRead } from "./client";

export const UNREADABLE = "Your tokens can't be read right now. Try again in a minute.";

/** What this wallet can swap for the USDC gap, or for the whole price when requested. */
export const tokenVerdictsRead = (
  wallet: string,
  due: bigint,
  locale: string,
  whole: boolean,
  mint?: string,
) =>
  queryOptions({
    queryKey: walletRead(
      wallet,
      "token-verdicts",
      due.toString(),
      locale,
      whole ? "whole" : "gap",
      mint ?? "",
    ),
    queryFn: async () => {
      const q = new URLSearchParams({
        wallet,
        ...(mint ? { mint } : {}),
        due: due.toString(),
        currency: playerCurrency(locale),
        locale,
        ...(whole ? { cover: "whole" } : {}),
      });
      const res = await fetch(`/api/tokens/verdicts?${q}`, { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as VerdictsReport & { error?: string };
      if (!res.ok || body.wallet !== wallet || body.due !== due.toString())
        throw new SwapRefused(body.error ?? UNREADABLE);
      return body;
    },
    staleTime: SHOWN_FOR.balance,
  });

export const creatorHoldingsRead = (wallet: string, locale: string) =>
  queryOptions({
    queryKey: walletRead(wallet, "creator-holdings", locale),
    retry: false,
    staleTime: SHOWN_FOR.balance,
    queryFn: async ({ signal }) => {
      const q = new URLSearchParams({ wallet, locale, currency: playerCurrency(locale), view: "holdings" });
      const res = await fetch(`/api/tokens/verdicts?${q}`, { cache: "no-store", signal });
      const body: CreatorHoldings = await res.json();
      if (!res.ok || body.wallet !== wallet || !Array.isArray(body.tokens)) throw new Error(UNREADABLE);
      return body;
    },
  });

/** The tokens this wallet holds, for My tokens: a public read of its balances, so nothing is signed for it. */
export const heldTokensRead = (wallet: string, locale: string) =>
  queryOptions({
    queryKey: walletRead(wallet, "held-tokens", locale),
    retry: false,
    staleTime: SHOWN_FOR.heldTokens,
    queryFn: async ({ signal }) => {
      const q = new URLSearchParams({ wallet, locale, currency: playerCurrency(locale), view: "held" });
      const res = await fetch(`/api/tokens/verdicts?${q}`, { cache: "no-store", signal });
      const body: HeldTokens = await res.json();
      if (!res.ok || body.wallet !== wallet || !Array.isArray(body.tokens)) throw new Error(UNREADABLE);
      return body;
    },
  });
