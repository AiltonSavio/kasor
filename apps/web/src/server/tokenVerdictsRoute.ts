import { isAddress } from "@solana/kit";
import { fiatCode } from "@/lib/localMoney";
import { type CoinGecko, CoinGeckoUnavailable } from "./coingecko";
import { createLimiter, limitMessage } from "./limiter";
import { clientAddress } from "./rpcProxy";
import { type Rpc, readVerdicts } from "./tokenVerdicts";

/** The most that can be asked about: 100,000 USDC, far above any Pack or Loan. */
const MAX_DUE = 100_000_000_000n;

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

function usableLocale(locale: string | null): string {
  try {
    return (locale && Intl.getCanonicalLocales(locale)[0]) || "en-US";
  } catch {
    return "en-US";
  }
}

/**
 * `GET /api/tokens/verdicts?wallet=<address>&due=<USDC base units>[&currency=brl][&locale=pt-BR]`: the wallet's tokens and
 * whether each can pay what it is short. Mainnet only, read-only; limited per address because each ask spends CoinGecko
 * requests.
 */
export function createVerdictsRoute(deps: {
  coingecko: () => CoinGecko;
  /** The mainnet RPC; without one every ask is answered 503. */
  rpc: Rpc | undefined;
  now?: () => number;
  perMinute?: number;
}) {
  const limiter = createLimiter({ windowMs: 60_000, max: deps.perMinute ?? 10, now: deps.now });
  let coingecko: CoinGecko | undefined;
  return async (request: Request): Promise<Response> => {
    const q = new URL(request.url).searchParams;
    const wallet = q.get("wallet") ?? "";
    const dueText = q.get("due") ?? "";
    const currency = q.get("currency") ? fiatCode(q.get("currency")) : "usd";
    if (!isAddress(wallet)) return reply(400, { error: "That is not a Solana wallet address." });
    if (!/^\d{1,12}$/.test(dueText) || BigInt(dueText) > MAX_DUE)
      return reply(400, { error: "The amount due must be whole USDC base units, at most 100,000 USDC." });
    if (!currency) return reply(400, { error: "That currency is not one CoinGecko prices." });

    const hit = limiter.hit(clientAddress(request));
    if (!hit.ok)
      return reply(
        429,
        { error: limitMessage(hit.retryAfterSecs) },
        { "retry-after": String(hit.retryAfterSecs) },
      );

    if (!deps.rpc) return reply(503, { error: "This server can't read wallet tokens." });
    coingecko ??= deps.coingecko();
    try {
      const report = await readVerdicts(
        { wallet, due: BigInt(dueText), currency, locale: usableLocale(q.get("locale")) },
        { coingecko, rpc: deps.rpc, now: deps.now },
      );
      return reply(200, report);
    } catch (e) {
      if (e instanceof CoinGeckoUnavailable)
        return reply(503, { error: "Token prices can't be read right now. Try again in a minute." });
      return reply(502, { error: "This wallet's tokens can't be read right now. Try again in a minute." });
    }
  };
}
