import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { localMoney } from "@/lib/localMoney";
import { pagePacks, type Unpayable } from "@/lib/tokenPack/community";
import { SwapBusy, type SwapQuote, SwapRefused } from "@/lib/tokenSwap";
import { type Market, verdictFor } from "@/lib/tokenVerdict";

type SwapAsk = { inputMint: string; spendable: bigint; short: bigint; estimate: bigint };
type Kept = Record<string, Unpayable>;

/** No wallet holds this much: the check asks about the route, never about a holder's balance. */
const ANY_BALANCE = 2n ** 64n;
const dollars = localMoney({ currency: "usd", locale: "en-US", usdcUsd: 1, usdcLocal: 1 });

/**
 * Whether each published page's token can pay for the cheapest Pack the page sells now (`pagePacks` of the Packs on
 * sale): CoinGecko's market passes the buyer's own check (`verdictFor`) and a swap route sells that Pack's price of it
 * for USDC, sized and held as a buyer's swap is (`quoteSwap`). A token that cannot is kept with the time it was first seen
 * so, in `file`, across restarts; the change from payable to not writes one `token-unpayable` line for the operator's
 * alert. A busy swap service, or a price that could not be read, changes nothing.
 */
export function tokenPayability(deps: {
  file: string;
  now: () => number;
  /** Every published page: its token and its Packs. */
  pages: () => { id: string; mint: string; packs: string[] }[];
  /** Every Pack on sale, with its price in dollars. */
  onSale: () => Promise<{ code: string; price: number }[]>;
  markets: (mints: string[]) => Promise<Map<string, Market>>;
  quote: (ask: SwapAsk) => Promise<SwapQuote>;
  alert: (line: Record<string, unknown>) => void;
}) {
  let kept: Kept = {};
  try {
    kept = JSON.parse(readFileSync(deps.file, "utf8"));
  } catch {}
  const save = () => {
    writeFileSync(`${deps.file}.new`, JSON.stringify(kept), { mode: 0o600 });
    renameSync(`${deps.file}.new`, deps.file);
  };

  async function check() {
    const pages = new Map(deps.pages().map((page) => [page.mint, page]));
    for (const mint of Object.keys(kept)) if (!pages.has(mint)) delete kept[mint];
    let onSale: { code: string; price: number }[];
    let markets: Map<string, Market>;
    try {
      [onSale, markets] = await Promise.all([deps.onSale(), deps.markets([...pages.keys()])]);
    } catch (error) {
      console.warn(JSON.stringify({ level: "warn", msg: "token-payability-unread", error: String(error) }));
      return save();
    }
    for (const [mint, page] of pages) {
      const price = Math.min(...pagePacks(onSale, page).map((pack) => pack.price));
      if (!Number.isFinite(price)) continue;
      const market = markets.get(mint);
      const verdict = verdictFor({
        mint,
        market: market?.decimals === undefined ? undefined : market,
        amount: ANY_BALANCE,
        decimals: market?.decimals ?? 0,
        frozen: false,
        gapUsd: price,
        money: dollars,
      });
      try {
        if (verdict.kind === "cant-pay") throw new SwapRefused(verdict.reason);
        const short = BigInt(Math.round(price * 1e6));
        await deps.quote({ inputMint: mint, spendable: ANY_BALANCE, short, estimate: verdict.spend ?? 0n });
        delete kept[mint];
      } catch (error) {
        if (!(error instanceof SwapRefused) || error instanceof SwapBusy) continue;
        const since = kept[mint]?.since ?? deps.now();
        if (!kept[mint])
          deps.alert({
            level: "error",
            msg: "token-unpayable",
            mint,
            day: new Date(since).toISOString().slice(0, 10),
            page: page.id,
            symbol: market?.symbol ?? "",
            price,
            reason: error.message,
            since: new Date(since).toISOString(),
          });
        kept[mint] = { since, price, reason: error.message };
      }
    }
    save();
  }

  return { check, unpayable: (mint: string): Unpayable | undefined => kept[mint] };
}
