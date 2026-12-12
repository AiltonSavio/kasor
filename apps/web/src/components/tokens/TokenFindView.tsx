import { packArtFor } from "@/lib/packArt";
import { tokenPath } from "@/lib/routes";
import type { FindReport, FoundToken } from "@/lib/tokenPack/token";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { PackFace } from "../PackArt";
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
      <div className="tk-search-head">
        <div>
          <h1 className="tk-title">Find a token</h1>
          <p className="tk-note">Choose what you’ll receive if you sell the Card you pull.</p>
          <form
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
        </div>
        <div className="tk-fan" aria-hidden="true">
          {[
            { name: "Pokémon Meadow", category: "Pokémon", price: 25 },
            { name: "One Piece Full Sail", category: "One Piece", price: 100 },
            { name: "Riftbound Ruins", category: "Riftbound", price: 50 },
          ].map((p) => (
            <PackFace
              key={p.name}
              src={packArtFor(p)}
              category={p.category}
              price={p.price}
              sizes="146px"
              priority="low"
            />
          ))}
        </div>
      </div>
      {error ? (
        <p className="tk-problem" role="alert">
          {error}
        </p>
      ) : null}
      {report?.note ? <p className="tk-note">{report.note}</p> : null}
      {report && report.tokens.length > 0 ? (
        <div className="tk-results">
          <Matches title="Solana" tokens={report.tokens.filter((t) => t.supported)} />
          <Matches title="Other networks" tokens={report.tokens.filter((t) => !t.supported)} />
        </div>
      ) : null}
      {report ? <CoinGeckoLink attribution={report.attribution} /> : null}
    </>
  );
}

function Matches({ title, tokens }: { title: string; tokens: FoundToken[] }) {
  if (!tokens.length) return null;
  return (
    <section>
      <h2 className="tk-group">
        {title} <span className="tk-count">{tokens.length}</span>
      </h2>
      <ul className="tk-found">
        {tokens.map((t) => {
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
