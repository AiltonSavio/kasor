import { isAddress } from "@solana/kit";
import type { CSSProperties } from "react";
import { InPlace } from "@/components/InPlace";
import { HOME_TITLE, PRODUCT_LINE } from "@/lib/brand";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import { changeWords } from "@/lib/ribbon";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { FindReport, FoundToken } from "@/lib/tokenPack/token";
import type { Coin } from "@/server/coins/coinRange";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { CoinGeckoLink } from "./CoinGeckoLink";
import { MintLogo } from "./MintHeader";

export type TrendCoin = Coin & { change24h?: number };

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** Tokens found by name, ticker or mint: Solana's link to their Packs, others say why they can't. */
export function TokenFindView({
  query,
  report,
  trends,
  trendsStale,
  slabs,
  loading,
  onQuery,
  error,
}: {
  query: string;
  trends?: TrendCoin[];
  /** Photos of real Cards in the Packs, one a franchise: decoration beside the search. */
  slabs?: string[];
  trendsStale?: boolean;
  loading?: boolean;
  report: FindReport | undefined;
  onQuery: (query: string) => void;
  error?: string;
}) {
  return (
    <>
      {trends?.length ? (
        <nav className="tk-strip" aria-label="Trending on Solana">
          <span className="tk-strip-label">{trendsStale ? "Last saved trends" : "Trending on Solana"}</span>
          <div className="tk-strip-track">
            <TrendList trends={trends} />
            {/* A second copy, so the strip can run round without a gap on a phone. */}
            <TrendList trends={trends} copy />
          </div>
        </nav>
      ) : null}
      <div className="tk-hero" data-searching={Boolean(query)}>
        {slabs?.length ? (
          <div className="tk-slabs" aria-hidden="true">
            {slabs.slice(0, 4).map((src) => (
              <span
                className="tk-slab"
                key={src}
                style={{ "--slab-art": `url(${JSON.stringify(src)})` } as CSSProperties}
              >
                {/* biome-ignore lint/performance/noImgElement: Collector Crypt's own card image */}
                <img src={src} alt="" decoding="async" />
              </span>
            ))}
          </div>
        ) : null}
        <h1 className="tk-title">{HOME_TITLE}</h1>
        <p className="tk-note">{PRODUCT_LINE}</p>
        <form
          key={query}
          className="tk-find"
          onReset={(event) => {
            event.preventDefault();
            const input = event.currentTarget.elements.namedItem("q");
            if (input instanceof HTMLInputElement) {
              input.value = "";
              input.focus();
            }
            onQuery("");
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const words = new FormData(e.currentTarget).get("q");
            onQuery(typeof words === "string" ? words : "");
          }}
        >
          <label className="visually-hidden" htmlFor="tk-q">
            A token's name, ticker or Solana mint
          </label>
          <div className="tk-find-row">
            <Button type="submit" variant="quiet" size="chip" aria-label="Find">
              <svg width="23" height="23" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M21 21l-5-5M18 10.5a7.5 7.5 0 1 0-15 0 7.5 7.5 0 1 0 15 0"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
            </Button>
            <input
              type="search"
              onPaste={(event) => {
                const mint = event.clipboardData.getData("text").trim();
                if (isAddress(mint)) {
                  event.preventDefault();
                  onQuery(mint);
                }
              }}
              onChange={(e) => {
                if (!e.target.value && query) onQuery("");
              }}
              placeholder="Name, ticker or Solana mint"
              id="tk-q"
              name="q"
              defaultValue={query}
              autoComplete="off"
              spellCheck={false}
              maxLength={64}
            />
            <Button type="reset" size="chip" variant="quiet" aria-label="Clear search">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M5 5l14 14M19 5L5 19"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
            </Button>
          </div>
        </form>
        <IntentLink className="tk-manage" href="/token-pack/preview">
          <span>Run a token?</span>
          <strong>Manage its page</strong>
          <svg
            className="tk-manage-arrow"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M4 12h16m-7-7 7 7-7 7"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </IntentLink>
        <CoinGeckoLink attribution={report?.attribution ?? ATTRIBUTION} />
        {query ? (
          <div className="tk-answers">
            {loading && query ? (
              <p role="status" className="tk-note">
                Searching…
              </p>
            ) : null}
            {error ? <InPlace because="field">{error}</InPlace> : null}
            {report?.note ? <p className="tk-note">{report.note}</p> : null}
            {report && report.tokens.length > 0 ? (
              <div className="tk-results">
                <Matches title="Solana" tokens={report.tokens.filter((t) => t.supported)} />
                <Matches title="Other networks" tokens={report.tokens.filter((t) => !t.supported)} />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

function TrendList({ trends, copy }: { trends: TrendCoin[]; copy?: boolean }) {
  return (
    <ul aria-hidden={copy || undefined} className={copy ? "tk-strip-copy" : undefined}>
      {trends.map((t) => (
        <li key={t.mint}>
          <IntentLink
            href={mintPath(t.mint)}
            title={`${t.name} · ${t.mint}`}
            tabIndex={copy ? -1 : undefined}
          >
            {t.image ? (
              <MintLogo key={t.image} image={t.image} size={22} />
            ) : (
              <span className="tk-logo" aria-hidden="true" />
            )}
            <strong>{t.symbol}</strong>
            {t.change24h === undefined ? null : (
              <span className={t.change24h < 0 ? "tk-down" : "tk-up"}>{changeWords(t.change24h)}</span>
            )}
          </IntentLink>
        </li>
      ))}
    </ul>
  );
}

function Matches({ title, tokens }: { title: string; tokens: (FoundToken | Coin)[] }) {
  if (!tokens.length) return null;
  return (
    <section>
      <h2 className="tk-group">
        {title} <span className="tk-count">{tokens.length}</span>
      </h2>
      <ul className="tk-found">
        {tokens.map((t) => {
          const match = "supported" in t ? t : undefined;
          const body = (
            <>
              {t.image ? (
                // biome-ignore lint/performance/noImgElement: a CoinGecko picture from an allowed host, shown small
                <img className="tk-logo" src={t.image} alt="" width={32} height={32} />
              ) : (
                <span className="tk-logo" aria-hidden="true" />
              )}
              <span className="tk-found-name">
                <strong>{t.symbol}</strong>{" "}
                {t.name !== t.symbol ? <span className="tk-meta">{t.name}</span> : null}
              </span>
              {match ? (
                <span className="tk-meta">
                  {match.chain}
                  {match.listed ? " · Listed on CoinGecko" : ""} · {usd(match.liquidityUsd)} in pools
                </span>
              ) : null}
              <code className="tk-found-mint">{t.mint}</code>
              {match?.reason ? <span className="tk-reason">{match.reason}</span> : null}
            </>
          );
          return (
            <li key={`${match?.chain ?? "Solana"}:${t.mint}`}>
              {!match || match.supported ? (
                <IntentLink className="tk-found-row" href={mintPath(t.mint)}>
                  {body}
                  <svg
                    className="tk-arrow"
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <path
                      d="M4 12h16m-7-7 7 7-7 7"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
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
    </section>
  );
}
