"use client";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { NETWORKS } from "@/lib/config";
import { useComparison } from "@/lib/data/tokenPacks";
import { formatCents } from "@/lib/money";
import type { Pack } from "@/lib/packs";
import type { TokenIdentity } from "@/lib/tokenPack/token";
import { formatTokenAmount } from "@/lib/tokenPay";
import { PackDetails } from "../PackDetails";
import { CoinGeckoLink } from "./CoinGeckoLink";

export function Comparison({
  pack,
  token,
  aboveUsdc,
}: {
  pack: Pack;
  token: TokenIdentity;
  aboveUsdc?: string;
}) {
  const query = useComparison(token.mint, pack.code, pack.price, aboveUsdc);
  const prices = query.error ? undefined : query.data?.prices;
  const chance = prices?.chance;
  return (
    <section className="tc-box">
      <strong>Estimated outcomes · {token.symbol}</strong>
      {prices ? (
        <>
          <dl className="tc-rows">
            {(["direct", "low", "typical", "high"] as const).map((key) => {
              const { usdc, units } = prices[key];
              return (
                <div key={key}>
                  <dt>
                    {{ direct: "Buy directly", low: "Low", typical: "Median", high: "High" }[key]} ·{" "}
                    {formatCents(BigInt(usdc))}
                  </dt>
                  <dd>{units ? formatTokenAmount(BigInt(units), token.decimals, "down") : "No quote"}</dd>
                </div>
              );
            })}
          </dl>
          <p>
            {chance
              ? ["better", "equal", "worse"]
                  .map(
                    (label, i) =>
                      `${Number((100 * [chance.better, chance.equal, chance.worse][i]).toFixed(2))}% ${label}`,
                  )
                  .join(" · ")
              : "We can’t compare every pull. Keep the Card or take USDC if there’s no route."}
          </p>
          <small>
            {token.mint === NETWORKS.mainnet.usdcMint ? "USDC estimates" : "Jupiter estimates"} at{" "}
            {new Date(query.data?.at ?? 0).toLocaleTimeString()} · Route costs included. Network fees in SOL
            are extra. No guaranteed minimum.
          </small>
        </>
      ) : (
        <p>{query.isPending ? "Checking the Cards in stock…" : "No complete comparison right now."}</p>
      )}
      <CoinGeckoLink attribution={ATTRIBUTION} />
      <details>
        <summary>Pack contents and odds</summary>
        <PackDetails pack={pack} />
      </details>
    </section>
  );
}
