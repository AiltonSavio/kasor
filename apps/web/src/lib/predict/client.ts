import type { Feed } from "@/server/predictFeed";

/** The app's own list of events; a failure is an error the Predictions tab turns into a sentence. */
export async function fetchPredictFeed(fetchFn: typeof fetch = fetch): Promise<Feed> {
  const res = await fetchFn("/api/predict/events");
  if (!res.ok) throw new Error(`The markets answered ${res.status}`);
  const body = (await res.json()) as Feed;
  if (!Array.isArray(body.events)) throw new Error("The markets list was unreadable");
  return body;
}

export type Quote = { contractsMicro: bigint; payoutUsd: bigint; feeUsd: bigint; costUsd: bigint };

/** The bet's own figures from our server, or undefined when there is no quote (the screen then falls back to the listed price). */
export async function fetchQuote(
  query: { marketId: string; side: "yes" | "no"; amount: bigint },
  fetchFn: typeof fetch = fetch,
): Promise<Quote | undefined> {
  try {
    const res = await fetchFn(
      `/api/predict/quote?marketId=${encodeURIComponent(query.marketId)}&side=${query.side}&amount=${query.amount}`,
    );
    if (!res.ok) return undefined;
    const b = (await res.json()) as Record<string, unknown>;
    if (b.available !== true) return undefined;
    const n = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? BigInt(v) : undefined);
    const [contractsMicro, payoutUsd, feeUsd, costUsd] = [
      n(b.contractsMicro),
      n(b.payoutUsd),
      n(b.feeUsd),
      n(b.costUsd),
    ];
    return contractsMicro === undefined ||
      payoutUsd === undefined ||
      feeUsd === undefined ||
      costUsd === undefined
      ? undefined
      : { contractsMicro, payoutUsd, feeUsd, costUsd };
  } catch {
    return undefined;
  }
}
