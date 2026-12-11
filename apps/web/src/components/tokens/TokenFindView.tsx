import type { FindReport } from "@/lib/tokenPack/token";
import { tokenPath } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { CoinGeckoLink } from "./CoinGeckoLink";

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Tokens found by name, ticker or mint: Solana's link to their Packs, others say why they can't. */
export function TokenFindView({
  query,
  report,
  onQuery,
  error,
}: {
  query: string;
  report: FindReport | undefined;
  onQuery: (query: string) => void;
  error?: string;
}) {
  return (
    <>
      <form
        className="tk-find"
        onSubmit={(e) => {
          e.preventDefault();
          const words = new FormData(e.currentTarget).get("q");
          onQuery(typeof words === "string" ? words : "");
        }}
      >
        <label className="tk-label" htmlFor="tk-q">
          A token's name, ticker or Solana mint
        </label>
        <div className="tk-find-row">
          <input
            id="tk-q"
            name="q"
            defaultValue={query}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
          />
          <Button type="submit" variant="primary" size="compact">
            Find
          </Button>
        </div>
      </form>
      {error ? (
        <p className="tk-problem" role="alert">
          {error}
        </p>
      ) : null}
      {report?.note ? <p className="tk-note">{report.note}</p> : null}
      {report && report.tokens.length > 0 ? (
        <ul className="tk-found">
          {report.tokens.map((t) => {
            const body = (
              <>
                {t.image ? (
                  // biome-ignore lint/performance/noImgElement: a CoinGecko picture from an allowed host, shown small
                  <img className="tk-logo" src={t.image} alt="" width={32} height={32} />
                ) : (
                  <span className="tk-logo" aria-hidden="true" />
                )}
                <span className="tk-found-name">
                  {t.symbol} <span className="tk-meta">{t.name}</span>
                </span>
                <span className="tk-meta">
                  {t.chain}
                  {t.listed ? " · Listed on CoinGecko" : ""} · {usd(t.liquidityUsd)} in pools
                </span>
                <code className="tk-found-mint">{t.mint}</code>
                {t.reason ? <span className="tk-reason">{t.reason}</span> : null}
              </>
            );
            return (
              <li key={`${t.chain}:${t.mint}`}>
                {t.supported ? (
                  <IntentLink className="tk-found-row" href={tokenPath(t.mint)}>
                    {body}
                  </IntentLink>
                ) : (
                  <div className="tk-found-row" aria-disabled="true">
                    {body}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {report ? <CoinGeckoLink attribution={report.attribution} /> : null}
    </>
  );
}
