import { address } from "@solana/kit";
import { usdcBalance } from "../chain";
import { readClaimBalance } from "../claim";
import { NETWORK } from "../config";
import { fetchLastExit } from "../exit";
import { fetchLoanForCard } from "../loans";
import { fetchPhoenixFills, fetchPhoenixMarkPrice, fetchPhoenixTraderState } from "../phoenixDeps";
import { settleKept } from "../pm/pending";
import { readPmPosition } from "../pm/positionRead";
import { readBetState } from "../predictRun";
import { fetchCandles } from "../priceHistory";
import { fetchMarketPrice } from "../trade";
import { fetchCardInfo } from "../useYours";
import type { KeyValue, LoanPorts } from "./ports";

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

/** The open Loan model's ports in the browser: Solana RPC, Coinbase, Phoenix, the predict API, localStorage. */
export function browserLoanPorts(): LoanPorts {
  return {
    network: NETWORK === "mainnet" ? "mainnet" : "devnet",
    clock: {
      now: () => Date.now(),
      after: (ms, run) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
    },
    chain: {
      loan: async (card) => (await fetchLoanForCard(address(card))) ?? null,
      card: (card, viewer) => fetchCardInfo(address(card), viewer ? address(viewer) : undefined),
      claim: (player) => readClaimBalance(address(player)),
      usdc: (holder) => usdcBalance(address(holder)),
      lastExit: (card, viewer) => fetchLastExit(address(card), viewer),
    },
    reads: {
      price: fetchMarketPrice,
      candles: fetchCandles,
      phoenix: { mark: fetchPhoenixMarkPrice, trader: fetchPhoenixTraderState, fills: fetchPhoenixFills },
      usdc: (holder) => usdcBalance(address(holder)),
      bet: (stored) => readBetState(stored),
      pm: { read: (position) => readPmPosition(position), settle: settleKept },
    },
    store: browserStore(),
  };
}
