import { postOrder } from "@/lib/predict/api";
import type { PredictChoice } from "@/lib/predict/markets";
import { buildOrderRequest } from "@/lib/predict/order";

export type QuoteAnswer =
  | { available: false; reason?: string }
  | { available: true; contractsMicro: string; payoutUsd: string; feeUsd: string; costUsd: string };

export type QuoteQuery = { marketId: string; side: "yes" | "no"; amount: bigint };

const TTL_SECONDS = 30;
const MIN_GAP_MS = 2_200;
const MAX_AMOUNT = 10_000_000_000n;
const MIN_AMOUNT = 5_000_000n;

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
  owner: string | undefined;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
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
