import { QueryClient, type QueryKey } from "@tanstack/react-query";

/**
 * How long a screen may show a held answer before it asks again, and how often a polled read is asked. `packs`,
 * `packPage`, `splitPrices`, `markets`, `marketHistory`, `balance` and `yours` are the spec's table "How stale may a
 * screen be"; the others are named here, each with its reason. A read's definition
 * takes its lifetime from here; a screen that needs fresher passes its own `staleTime` beside the read.
 */
export const SHOWN_FOR = {
  packs: 60_000,
  packPage: 60_000,
  splitPrices: 60_000,
  markets: 5_000,
  marketHistory: 15_000,
  /** The table: the last copy is shown while each screen's arrival reads it again, and any action refreshes it. */
  balance: 0,
  /** The Config's limits come with the Pool's funds and what is lent, which every Loan moves. */
  loanLimits: 60_000,
  /** The World preview's markets and a pack's filling splits, at the pace they were polled before. */
  /** Jupiter caches its event list on the server for one minute. */
  jupiterEvents: 60_000,
  worldMarkets: 30_000,
  /** The result of a World preview market a wallet bet on, until it is decided. */
  worldResults: 60_000,
  fillingSplits: 10_000,
  /** A wallet's prediction positions, and one side's shares, at the pace they were read before. */
  holdings: 60_000,
  position: 10_000,
  /** The table: a wallet's Cards and Loans are read again on each screen's arrival. */
  yours: 0,
  /** Purchases: every second while one is under way, so its Card shows as it lands; otherwise every 15 s. */
  purchasesUnderWay: 1000,
  purchases: 15_000,
} as const;

/** One client per page in the browser, one per request on the server. */
export function newDataClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // A read that should retry does so in its own function; a failed refresh keeps the held answer.
        retry: false,
        gcTime: 10 * 60_000,
      },
    },
  });
}

/** Every read of one wallet's state starts with this, so an action can refresh them together. */
export const walletKey = (address: string) => ["wallet", address] as const;

export const walletRead = <const T extends readonly unknown[]>(address: string, ...rest: T) =>
  [...walletKey(address), ...rest] as const satisfies QueryKey;

/** After the Player's own action: every read of that wallet is refreshed now, and the ones on no screen when next shown. */
export function walletChanged(client: QueryClient, address: string) {
  return client.invalidateQueries({ queryKey: walletKey(address) });
}
