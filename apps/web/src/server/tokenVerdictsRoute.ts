import { isAddress } from "@solana/kit";
import { fiatCode } from "@/lib/localMoney";
import { MAX_PREVIEW_DUE } from "@/lib/walletPreview";
import { type CoinGecko, CoinGeckoUnavailable } from "./coingecko";
import { createLimiter, limitMessage } from "./limiter";
import { type Rpc, readCreatorHoldings, readHeldTokens, readVerdicts } from "./tokenVerdicts";
import { visitorAddress } from "./visitor";

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });

function usableLocale(locale: string | null): string {
  try {
    return (locale && Intl.getCanonicalLocales(locale)[0]) || "en-US";
  } catch {
    return "en-US";
  }
}

export function createVerdictsRoute(deps: {
  coingecko: () => CoinGecko;
  rpc: Rpc | undefined;
  now?: () => number;
  perMinute?: number;
}) {
  const limiter = createLimiter({ windowMs: 60_000, max: deps.perMinute ?? 10, now: deps.now });
  let coingecko: CoinGecko | undefined;
  return async (request: Request): Promise<Response> => {
    const q = new URL(request.url).searchParams;
    const wallet = q.get("wallet") ?? "";
    const view = q.get("view");
    const creator = view === "holdings";
    const held = view === "held";
    const dueText = creator || held ? "0" : (q.get("due") ?? "");
    const currency = q.get("currency") ? fiatCode(q.get("currency")) : "usd";
    if (!isAddress(wallet)) return reply(400, { error: "That is not a Solana wallet address." });
    if (!/^\d{1,12}$/.test(dueText) || BigInt(dueText) > MAX_PREVIEW_DUE)
      return reply(400, { error: "The amount due must be whole USDC base units, at most 100,000 USDC." });
    if (!currency) return reply(400, { error: "That currency is not one CoinGecko prices." });

    const hit = limiter.hit(visitorAddress(request));
    if (!hit.ok)
      return reply(
        429,
        { error: limitMessage(hit.retryAfterSecs) },
        { "retry-after": String(hit.retryAfterSecs) },
      );

    if (!deps.rpc) return reply(503, { error: "This server can't read wallet tokens." });
    coingecko ??= deps.coingecko();
    try {
      if (held)
        return reply(
          200,
          await readHeldTokens(
            { wallet, currency, locale: usableLocale(q.get("locale")) },
            { coingecko, rpc: deps.rpc },
          ),
        );
      if (creator)
        return reply(
          200,
          await readCreatorHoldings(
            { wallet, currency, locale: usableLocale(q.get("locale")) },
            { coingecko, rpc: deps.rpc },
          ),
        );
      const report = await readVerdicts(
        {
          wallet,
          due: BigInt(dueText),
          mint: q.get("mint") ?? undefined,
          currency,
          locale: usableLocale(q.get("locale")),
          cover: q.get("cover") === "whole" ? "whole" : "gap",
        },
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
