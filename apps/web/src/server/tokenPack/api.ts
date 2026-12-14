// The token screens' three addresses: `GET /api/tokens/<mint>`, `GET /api/tokens/find?q=` and
// `GET /api/tokens/<mint>/packs`. Wallets never reach them: every answer is about a token and the Packs, so it can be
// shared, and the identity is kept by any cache for a minute.

import { isAddress } from "@solana/kit";
import type { TokenNames } from "@/lib/tokenPack/token";
import type { TokenTicker } from "@/lib/tokenTicker";
import { type CoinGecko, CoinGeckoNoPrice, CoinGeckoUnavailable } from "../coingecko";
import { limitMessage, type SharedLimiter } from "../limiter";
import { visitorAddress } from "../visitor";
import { comparison } from "./compare";
import {
  findTokens,
  readFacts,
  readIdentity,
  readTokenPackSnapshot,
  type TokenPackDeps,
  tokenNames,
} from "./read";

const MAX_QUERY = 64;

type Deps = Omit<TokenPackDeps, "coingecko"> & {
  /** Undefined when the server has no CoinGecko key. */
  coingecko: (() => CoinGecko) | undefined;
  /** One count for the three addresses, kept for every instance of the server: each check can ask Jupiter 12 times. */
  limiter: SharedLimiter;
};

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(
    JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
    {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
    },
  );

const UNAVAILABLE = () =>
  reply(503, {
    code: "PRICES_UNAVAILABLE",
    error: "Token prices can't be read right now. Try again in a minute.",
  });
const UNKNOWN = () =>
  reply(404, {
    code: "UNKNOWN_TOKEN",
    error:
      "CoinGecko lists no Solana token at this address. Check you copied the token's mint, not a wallet or a pool.",
  });
const NO_PRICE = (token?: TokenNames) =>
  reply(503, {
    code: "NO_PRICE",
    ...(token ? { token } : {}),
    error:
      "CoinGecko has no price for this token right now: nothing has traded it lately. Packs open only on tokens with a price. Try again later.",
  });
const INVALID = () => reply(400, { code: "INVALID_MINT", error: "That is not a Solana token address." });

export function createTokenPackApi(deps: Deps) {
  let coingecko: CoinGecko | undefined;

  async function answer(
    request: Request,
    work: (full: TokenPackDeps) => Promise<Response>,
    /** The token asked about: a refusal for want of a price still names it. */
    mint?: string,
  ): Promise<Response> {
    const hit = await deps.limiter.hit(visitorAddress(request));
    if (!hit.ok)
      return reply(
        429,
        { code: "TOO_MANY", error: limitMessage(hit.retryAfterSecs) },
        { "retry-after": String(hit.retryAfterSecs) },
      );
    if (!deps.coingecko) return UNAVAILABLE();
    coingecko ??= deps.coingecko();
    try {
      return await work({ ...deps, coingecko });
    } catch (e) {
      if (e instanceof CoinGeckoNoPrice)
        return NO_PRICE(mint && e.listing ? tokenNames(mint, e.listing) : undefined);
      if (e instanceof CoinGeckoUnavailable) return UNAVAILABLE();
      throw e;
    }
  }

  return {
    identity(request: Request, mint: string): Promise<Response> {
      if (!isAddress(mint)) return Promise.resolve(INVALID());
      return answer(
        request,
        async (full) => {
          const identity = await readIdentity(mint, full);
          return identity ? reply(200, identity, { "cache-control": "public, max-age=60" }) : UNKNOWN();
        },
        mint,
      );
    },

    /** A token's price line: its name, ticker, picture, price and day's change (the ribbon, Your Cards' shelves). */
    ticker(request: Request, mint: string): Promise<Response> {
      if (!isAddress(mint)) return Promise.resolve(INVALID());
      return answer(request, async (full) => {
        const facts = await readFacts(mint, full);
        if (!facts) return UNKNOWN();
        const { identity, market } = facts;
        const ticker: TokenTicker = {
          mint,
          name: identity.name,
          symbol: identity.symbol,
          ...(identity.image ? { image: identity.image } : {}),
          priceUsd: market.priceUsd,
          ...(market.change24h === undefined ? {} : { change24h: market.change24h }),
        };
        return reply(200, ticker, { "cache-control": "public, max-age=60" });
      });
    },

    find(request: Request): Promise<Response> {
      const q = new URL(request.url).searchParams.get("q") ?? "";
      if (q.length > MAX_QUERY)
        return Promise.resolve(
          reply(400, { code: "TOO_LONG", error: "Type a token's name, ticker or mint." }),
        );
      return answer(request, async (full) => reply(200, await findTokens(q, full)));
    },

    packs(request: Request, mint: string): Promise<Response> {
      if (!isAddress(mint)) return Promise.resolve(INVALID());
      return answer(request, async (full) => {
        const snapshot = await readTokenPackSnapshot(mint, full);
        if (!snapshot) return UNKNOWN();
        const { report } = snapshot;
        const code = new URL(request.url).searchParams.get("compare");
        if (code) {
          const row = report.packs.find((p) => p.code === code);
          if (!row || row.eligibility.state === "unavailable")
            return reply(409, { error: row?.eligibility.reason ?? "Pack unavailable." });
          const pack = snapshot.packs.find((p) => p.code === code);
          const stock = snapshot.stock.stock(code);
          const result =
            pack &&
            stock &&
            (await comparison(mint, pack, stock, full.network, row.eligibility.unquotable?.aboveUsdc).catch(
              () => undefined,
            ));
          return result ? reply(200, result) : reply(503, { error: "Waiting for a complete stock reading." });
        }
        return reply(200, report);
      });
    },
  };
}
