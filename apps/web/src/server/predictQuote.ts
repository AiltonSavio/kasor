import { postOrder } from "@/lib/predict/api";
import type { PredictChoice } from "@/lib/predict/markets";
import { buildOrderRequest } from "@/lib/predict/order";

/** What the browser gets: the build's own figures as strings. Never a transaction, an account or an id. */
export type QuoteAnswer =
  | { available: false; reason?: string }
  | { available: true; contractsMicro: string; payoutUsd: string; feeUsd: string; costUsd: string };

export type QuoteQuery = { marketId: string; side: "yes" | "no"; amount: bigint };

const TTL_SECONDS = 30;
const MIN_GAP_MS = 2_200;
const MAX_AMOUNT = 10_000_000_000n;
const MIN_AMOUNT = 5_000_000n;

/** A market id, a side and an amount in USDC base units; anything else is not a question we ask the API. */
export function parseQuoteQuery(url: URL): QuoteQuery | undefined {
  const marketId = url.searchParams.get("marketId") ?? "";
  const side = url.searchParams.get("side");
  const amountText = url.searchParams.get("amount") ?? "";
  if (
    !/^[A-Za-z0-9][A-Za-z0-9-]{2,80}$/.test(marketId) ||
    (side !== "yes" && side !== "no") ||
    !/^\d{1,12}$/.test(amountText)
  )
    return undefined;
  const amount = BigInt(amountText);
  if (amount < MIN_AMOUNT || amount > MAX_AMOUNT) return undefined;
  return { marketId, side, amount };
}

export type QuoteDeps = {
  /** A public address that holds USDC, used only to have the order built so its figures can be read. Never a key; never signed. */
  owner: string | undefined;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Unix seconds. */
  now?: () => number;
  /** Milliseconds, for spacing calls. */
  clock?: () => number;
};

const cache = new Map<string, { at: number; answer: QuoteAnswer }>();
let lastCall = 0;
let queue: Promise<unknown> = Promise.resolve();
export function resetQuoteState() {
  cache.clear();
  lastCall = 0;
  queue = Promise.resolve();
}

/**
 * The order's own contracts, payout and fee for a bet, read from a build made for the configured stand-in owner, so a Player sees them
 * before they borrow. The transaction of that build is dropped here and is never signed or sent by anyone. Calls to the API are one at a
 * time, two seconds apart (the keyless limit), and a quote is kept for 30 seconds.
 */
export async function quoteFor(query: QuoteQuery, deps: QuoteDeps): Promise<QuoteAnswer> {
  if (!deps.owner) return { available: false };
  const now = (deps.now ?? (() => Math.floor(Date.now() / 1000)))();
  const key = `${query.marketId}:${query.side}:${query.amount}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_SECONDS) return hit.answer;
  const owner = deps.owner;
  let unread = false;
  const run = async (): Promise<QuoteAnswer> => {
    const clock = deps.clock ?? (() => Date.now());
    const wait = lastCall + MIN_GAP_MS - clock();
    if (wait > 0) await (deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms))))(wait);
    lastCall = clock();
    // The request is built exactly as the Player's will be, from a one-market choice that carries the same limits.
    const choice: PredictChoice = {
      eventId: "quote",
      title: "quote",
      kind: "sports",
      closeTime: 0n,
      options: [{ marketId: query.marketId, label: "quote", yesPriceUsd: 1n, noPriceUsd: 1n, closeTime: 0n }],
      fill: "keeper",
      minOrder: MIN_AMOUNT,
      maxOrder: null,
    };
    const request = buildOrderRequest({
      owner,
      choice,
      option: choice.options[0],
      side: query.side,
      amount: query.amount,
    });
    const built = await postOrder(request, deps.fetch);
    // A read that failed ("try again") is not an answer about the market: it is not kept.
    if (!built.ok) {
      if (built.refusal.kind === "try-again") unread = true;
      return { available: false, reason: built.refusal.kind };
    }
    const { placed } = built;
    if (
      placed.contractsMicro === null ||
      placed.payoutUsd === null ||
      placed.feeUsd === null ||
      placed.costUsd === null
    )
      return { available: false };
    return {
      available: true,
      contractsMicro: placed.contractsMicro.toString(),
      payoutUsd: placed.payoutUsd.toString(),
      feeUsd: placed.feeUsd.toString(),
      costUsd: placed.costUsd.toString(),
    };
  };
  const answer = queue.then(run, run) as Promise<QuoteAnswer>;
  queue = answer.catch(() => undefined);
  let failed = false;
  const out = await answer.catch((): QuoteAnswer => {
    failed = true;
    return { available: false };
  });
  if (!failed && !unread) cache.set(key, { at: now, answer: out });
  return out;
}
