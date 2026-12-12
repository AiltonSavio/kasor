import { formatPrice } from "@/lib/packs";
import { tokenBuyPath } from "@/lib/routes";
import type { TokenPacksReport } from "@/lib/tokenPack/token";
import { filterRows, type PackFilter, packFilters, STATE_WORDS } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { CoinGeckoLink } from "./CoinGeckoLink";

const timeOf = (at: number) =>
  new Date(at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** The Packs a Player could open for one token, each Available, Limited or Unavailable with its reason. */
export function TokenPacksView({
  report,
  filter,
  onFilter,
  onRefresh,
  shareUrl,
  refreshing = false,
}: {
  report: TokenPacksReport;
  filter: PackFilter;
  /** Changes one filter, keeping the other. */
  onFilter: (change: PackFilter) => void;
  onRefresh: () => void;
  shareUrl: string;
  refreshing?: boolean;
}) {
  const { token } = report;
  const { franchises, prices } = packFilters(report.packs);
  const rows = filterRows(report.packs, filter);
  return (
    <>
      <section className="tk-token" aria-label="The token">
        <div className="tk-token-head">
          {token.image ? (
            // biome-ignore lint/performance/noImgElement: a CoinGecko picture from an allowed host, shown small
            <img className="tk-logo" src={token.image} alt="" width={40} height={40} />
          ) : null}
          <div>
            <h2 className="tk-name">{token.name}</h2>
            <p className="tk-meta">
              {token.symbol} · Solana
              {report.priceUsd === undefined ? null : ` · $${Number(report.priceUsd.toPrecision(4))}`}
            </p>
          </div>
        </div>
        <p className="tk-mint">
          <span className="tk-label">Mint</span> <code>{token.mint}</code>
        </p>
        <label className="tk-share">
          <span className="tk-label">Share this token's Packs</span>
          <input readOnly value={shareUrl} onFocus={(e) => e.currentTarget.select()} />
        </label>
        <dl className="tk-sides">
          <div>
            <dt className="tk-side-title">You receive {token.symbol}</dt>
            <dd className="tk-side-note">In your own wallet, if you sell the Card you pull.</dd>
          </div>
          <div>
            <dt className="tk-side-title">You pay in USDC or a token you hold, chosen when you pay</dt>
            <dd className="tk-side-note">What you pay with never changes what you receive.</dd>
          </div>
        </dl>
      </section>
      {report.swapsLive ? null : (
        <p className="tk-note">
          Prices and swap routes are read from Solana mainnet. On devnet no sale is swapped.
        </p>
      )}
      {report.problem ? (
        <p className="tk-problem" role="status">
          {report.problem}
        </p>
      ) : null}
      <fieldset className="tk-filters">
        <legend className="visually-hidden">Filter by franchise</legend>
        <Button
          size="chip"
          aria-pressed={filter.franchise === undefined}
          className={filter.franchise === undefined ? "on" : undefined}
          onClick={() => onFilter({ franchise: undefined })}
        >
          Every franchise
        </Button>
        {franchises.map((f) => (
          <Button
            key={f.id}
            size="chip"
            aria-pressed={filter.franchise === f.id}
            className={filter.franchise === f.id ? "on" : undefined}
            onClick={() => onFilter({ franchise: f.id })}
          >
            {f.label}
          </Button>
        ))}
      </fieldset>
      <fieldset className="tk-filters">
        <legend className="visually-hidden">Filter by price</legend>
        <Button
          size="chip"
          aria-pressed={filter.price === undefined}
          className={filter.price === undefined ? "on" : undefined}
          onClick={() => onFilter({ price: undefined })}
        >
          Any price
        </Button>
        {prices.map((p) => (
          <Button
            key={p}
            size="chip"
            aria-pressed={filter.price === p}
            className={filter.price === p ? "on" : undefined}
            onClick={() => onFilter({ price: p })}
          >
            {formatPrice(p)}
          </Button>
        ))}
      </fieldset>
      {rows.length === 0 ? (
        <p className="tk-empty">No Pack matches these filters.</p>
      ) : (
        <ul className="tk-packs">
          {rows.map((row) => (
            <li key={row.code} className="tk-pack" data-state={row.eligibility.state}>
              <span className="tk-pack-name">{row.name}</span>
              <span className="tk-pack-price">{formatPrice(row.price)}</span>
              <span className="tk-state">{STATE_WORDS[row.eligibility.state]}</span>
              <span className="tk-reason">{row.eligibility.reason}</span>
              {row.eligibility.state === "unavailable" ? null : (
                <Button size="small" variant="primary" href={tokenBuyPath(token.mint, row.code)}>
                  Buy
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="tk-checked">
        <span>
          Checked at {timeOf(report.checkedAt)} UTC. Prices and routes change: each Pack is checked again
          before you pay.
        </span>
        <Button size="small" variant="quiet" onClick={onRefresh} disabled={refreshing}>
          {refreshing ? "Checking…" : "Check again"}
        </Button>
      </p>
      <CoinGeckoLink attribution={report.attribution} />
    </>
  );
}
