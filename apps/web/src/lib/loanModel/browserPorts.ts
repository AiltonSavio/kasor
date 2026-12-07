import { address } from "@solana/kit";
import type { QueryClient } from "@tanstack/react-query";
import { NETWORK } from "../config";
import { cardInfoRead, cardLoanRead } from "../data/cards";
import { pmPositionRead } from "../data/positions";
import { claimRead, usdcRead } from "../data/wallet";
import { fetchLastExit } from "../exit";
import { fetchPhoenixFills, fetchPhoenixMarkPrice, fetchPhoenixTraderState } from "../phoenixDeps";
import { settleKept } from "../pm/pending";
import { readBetState } from "../predict/betRead";
import { fetchCandles } from "../priceHistory";
import { fetchMarketPrice } from "../trade";
import { type KeyValue, type LoanPorts, systemClock } from "./ports";

const NO_STORAGE: KeyValue = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

function browserStore(): KeyValue {
  if (typeof window === "undefined") return NO_STORAGE;
  return {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
    subscribe(onChange) {
      const follow = (e: StorageEvent) => onChange(e.key);
      window.addEventListener("storage", follow);
      return () => window.removeEventListener("storage", follow);
    },
  };
}

/**
 * The open Loan model's ports in the browser: Solana RPC, Coinbase, Phoenix, the predict API, localStorage. The Loan,
 * the Card's record and the balances are read through the page's data cache, always afresh (`staleTime: 0`): a read the
 * screen already has on its way is joined instead of asked twice, and every answer is kept for the other screens.
 */
export function browserLoanPorts(client: QueryClient): LoanPorts {
  const fresh = { staleTime: 0 };
  return {
    network: NETWORK === "mainnet" ? "mainnet" : "devnet",
    clock: systemClock,
    chain: {
      loan: (card) => client.fetchQuery({ ...cardLoanRead(card), ...fresh }),
      card: (card, viewer) => client.fetchQuery({ ...cardInfoRead(card, viewer), ...fresh }),
      claim: (player) => client.fetchQuery({ ...claimRead(player), ...fresh }),
      usdc: (holder) => client.fetchQuery({ ...usdcRead(holder), ...fresh }),
      lastExit: (card, viewer) => fetchLastExit(address(card), viewer),
    },
    reads: {
      price: fetchMarketPrice,
      candles: fetchCandles,
      phoenix: { mark: fetchPhoenixMarkPrice, trader: fetchPhoenixTraderState, fills: fetchPhoenixFills },
      usdc: (holder) => client.fetchQuery({ ...usdcRead(holder), ...fresh }),
      bet: (stored) => readBetState(stored),
      pm: {
        read: (position) => client.fetchQuery({ ...pmPositionRead(position), ...fresh }),
        settle: settleKept,
      },
    },
    store: browserStore(),
  };
}
