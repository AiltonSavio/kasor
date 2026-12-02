import { nowSeconds } from "@/lib/pm/client";
import { historyOf, type MarketHistory } from "@/lib/pm/history";
import { PROGRAM, yesPrice } from "@/lib/pm/market";
import { marketClient } from "@/lib/pm/settings";
import { createTradeReader, rpcOver } from "@/server/marketHistory";
import { offeredMarket } from "@/server/offeredMarket";

/** How long an answer is kept before the chain is asked again. */
const FRESH_MS = 15_000;
/** The activity rows the screen shows. */
const ROWS = 20;

let reader: ReturnType<typeof createTradeReader> | undefined;
const answers = new Map<string, { at: number; history: MarketHistory }>();

/**
 * A market's statistics, activity and price line (ticket 100), from its swaps on chain, read on the server and kept a few
 * seconds. Answers 503 when the chain cannot be read: the screen then leaves these parts out.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ market: string }> }) {
  const { market: address } = await params;
  const kept = answers.get(address);
  if (kept && Date.now() - kept.at < FRESH_MS) return Response.json(kept.history);
  try {
    const found = await offeredMarket(address);
    if (!found) return Response.json({ error: "No such market." }, { status: 404 });
    const { market } = found;
    reader ??= createTradeReader(rpcOver((await marketClient()).connection.rpcEndpoint), PROGRAM);
    const trades = await reader.trades(address);
    const now = nowSeconds();
    const at = Math.min(now, market.end);
    const last = trades.at(-1)?.yes ?? market.seed ?? 0.5;
    const history = historyOf(trades, {
      start: market.start,
      seed: market.seed ?? 0.5,
      now: { at, yes: found.open ? yesPrice(market, now) : last },
    });
    const answer = { ...history, activity: history.activity.slice(0, ROWS) };
    answers.set(address, { at: Date.now(), history: answer });
    return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "The history could not be read." }, { status: 503 });
  }
}
