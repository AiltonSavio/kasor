import { type Query, QueryCache, QueryClient, type QueryKey } from "@tanstack/react-query";

/**
 * How long a screen may show a held answer before it asks again, and how often a polled read is asked. `packs`,
 * `packPage`, `splitPrices`, `balance`, `yours` and `cardRecord` are the spec's table "How stale may a
 * screen be"; the others are named here, each with its reason. A read's definition
 * takes its lifetime from here; a screen that needs fresher passes its own `staleTime` beside the read.
 */
export const SHOWN_FOR = {
  packs: 60_000,
  /** Refresh the weekly standings and remaining time each minute. */
  board: 60_000,
  /** The server keeps CoinGecko's trending pools ten minutes. */
  coinTrending: 10 * 60_000,
  /** Public Pack totals have a one-minute cache at checkout. */
  mostOpened: 60_000,
  /** One coin's three-day holds over 30 days: the server keeps it an hour, and it moves by the hour. */
  coinRange: 60 * 60_000,
  packPage: 60_000,
  splitPrices: 60_000,
  /** The table: the last copy is shown while each screen's arrival reads it again, and any action refreshes it. */
  balance: 0,
  /** The Config's limits come with the Pool's funds and what is lent, which every Loan moves. */
  loanLimits: 60_000,
  /** The Attestor keeps its lending checks for 30 seconds. */
  capabilities: 30_000,
  cardLending: 30_000,
  fillingSplits: 10_000,
  /** A running Pack Split's own page, at the pace it was read before. */
  split: 4_000,
  /** Keep the two seats current while another Player joins or leaves. */
  room: 4_000,
  /** A Battle read from the network, to see whether it is late: that is said after three minutes. */
  battle: 15_000,
  /** The table: a wallet's Cards and Loans are read again on each screen's arrival. */
  yours: 0,
  /** The table: a Card's record and picture, 5 minutes. */
  cardRecord: 5 * 60_000,
  /** A Card's Buyback Price is a price, held as long as the table holds the pack list's prices. */
  buyback: 60_000,
  /** How fresh a read must be for an open Loan's screen to take it on arrival instead of reading it again. */
  loanArrival: 5_000,
  /** A known wallet's Cards read behind the home screen: once per half minute there, not on every return to it. */
  yoursInBackground: 30_000,
  /** Purchases: every second while one is under way, so its Card shows as it lands; otherwise every 15 s. */
  purchasesUnderWay: 1000,
  purchases: 15_000,
  /** A checkout session is read again on each arrival: its pack, its Card or its sale may have moved meanwhile. */
  checkoutSession: 0,
  /** A checkout session whose pack is opening or whose sale is confirming: every 3 s until it settles. */
  checkoutSettling: 3000,
  /** A deposit token's price for an amount: CoinGecko's on-chain prices are a minute old at most on its side. */
  checkoutDeposit: 60_000,
  /** A sale's swap route: asked again before the wallet approves, so this only keeps the button honest. */
  saleRoute: 30_000,
  /** Appearance uses the same one-minute CoinGecko market read. */
  tokenAppearance: 60_000,
  /** A just-delivered Card whose seller names no Buyback Price yet: asked every 2 s, as the rip asks. */
  buybackWaiting: 2000,
  /** The claimed tokens' list: the server and the edge keep it a minute. */
  claimedTokens: 60_000,
  /** A token's price and Packs: the server keeps CoinGecko's price a minute. */
  tokenPacks: 60_000,
  /** Creator approval or publication may change between visits. */
  publicPage: 0,
  /** Only the in-memory wallet session holds private designs. */
  creatorPages: Infinity,
  /** A cold catalogue builds after the first response. */
  tokenPackRetry: 5000,
  /** The ribbon's token price: CoinGecko's on-chain market, which the server keeps a minute. */
  tokenTicker: 60_000,
  /** The token page a Card was bought through: fixed for that Purchase, so asked again only after a long while. */
  cardOrigin: 10 * 60_000,
  /** A logo's colour: read from its pixels, which never change at one address, so once a visit. */
  logoAccent: Number.POSITIVE_INFINITY,
  /** Tokens found by name: CoinGecko's search, which the server keeps a minute. */
  tokenFind: 60_000,
  /** The tokens a wallet holds, for My tokens: a list to pick from, priced by a market read the server keeps a minute. */
  heldTokens: 60_000,
} as const;

/**
 * A read asked again draws from its last answer. TanStack Query keeps an answer while it asks again, but a read that was
 * refused with nothing to show goes back to "pending" (no error, no data) for as long as it is asked, and a screen draws
 * pending as its skeleton: on every tab return, retry or poll. The cache keeps the refusal on such a read until the next
 * answer or refusal replaces it.
 */
function keepRefusalsWhileAskedAgain(cache: QueryCache) {
  const refusals = new WeakMap<Query, unknown>();
  cache.subscribe((event) => {
    if (event.type !== "updated") return;
    const { query, action } = event;
    if (action.type === "error") refusals.set(query, action.error);
    else if (action.type === "setState" && query.state.status !== "error") refusals.delete(query);
    else if (action.type === "fetch" && query.state.status === "pending" && refusals.has(query))
      query.setState({ status: "error", error: refusals.get(query) });
  });
  return cache;
}

/** One client per page in the browser, one per request on the server. */
export function newDataClient() {
  return new QueryClient({
    queryCache: keepRefusalsWhileAskedAgain(new QueryCache()),
    defaultOptions: {
      queries: {
        // A read that should retry does so in its own function; a failed refresh keeps the held answer.
        retry: false,
        gcTime: 10 * 60_000,
      },
    },
  });
}

let browserClient: QueryClient | undefined;

/** Non-React actions and the page provider share a cache. Server renders stay isolated. */
export function pageDataClient() {
  if (typeof window === "undefined") return newDataClient();
  browserClient ??= newDataClient();
  return browserClient;
}

/** Every read of one wallet's state starts with this, so an action can refresh them together. */
export const walletKey = (address: string) => ["wallet", address] as const;

export const walletRead = <const T extends readonly unknown[]>(address: string, ...rest: T) =>
  [...walletKey(address), ...rest] as const satisfies QueryKey;

/**
 * After the Player's own action: every read of that wallet, what an action can move on a Card (its record, Loan and
 * Buyback Price, also when read in a batch) and the lending limits are refreshed now; those on no screen when next shown.
 */
export function walletChanged(client: QueryClient, address: string) {
  return Promise.all([
    client.invalidateQueries({ queryKey: walletKey(address) }),
    client.invalidateQueries({
      predicate: ({ queryKey: [subject, , part] }) =>
        subject === "card" && (part === "info" || part === "loan" || part === "buyback"),
    }),
    client.invalidateQueries({ queryKey: ["buybacks"] }),
    // A Borrow or a repayment moves what the Pool has lent.
    client.invalidateQueries({ queryKey: ["loan-limits"] }),
  ]);
}
