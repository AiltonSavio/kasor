import { useEffect, useMemo, useRef, useState } from "react";
import { ALL } from "@/lib/packFilter";
import { formatPrice, type Pack } from "@/lib/packs";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { TokenPackRow, TokenPacksReport } from "@/lib/tokenPack/token";
import { filterRows, type PackFilter, packFilters, STATE_WORDS } from "@/lib/tokenPack/view";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { PackCarousel } from "../PackCarousel";
import { PackChips } from "../PackChips";
import { PackDetails } from "../PackDetails";
import { PackFacts } from "../PackFacts";
import { CoinGeckoLink } from "./CoinGeckoLink";

const timeOf = (at: number) =>
  new Date(at).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

function Icon({ path }: { path: string }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

export function ShareToken({ url }: { url: string }) {
  const [result, setResult] = useState<"copied" | "manual">();
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setResult("copied");
    } catch {
      setResult("manual");
    }
  }
  return (
    <div className="tk-share">
      <Button
        size="chip"
        onClick={copy}
        aria-live="polite"
        onBlur={() => {
          if (result === "copied") setResult(undefined);
        }}
      >
        {result === "copied" ? (
          <Icon path="m4 12 5 5L20 6" />
        ) : (
          <Icon path="M9 15l6-6M7 11l-2 2a4.3 4.3 0 0 0 6 6l2-2M11 7l2-2a4.3 4.3 0 0 1 6 6l-2 2" />
        )}
        <span>{result === "copied" ? "Copied" : "Copy link"}</span>
      </Button>
      <input
        hidden={result !== "manual"}
        aria-label="Copy this link manually"
        readOnly
        value={url}
        onFocus={(e) => e.currentTarget.select()}
      />
    </div>
  );
}

function TokenStrip({
  report,
  shareUrl,
  available,
}: {
  report: TokenPacksReport;
  shareUrl: string;
  available: boolean;
}) {
  const { token } = report;
  return (
    <section className="tk-token" aria-label="The token">
      <div className="tk-identity">
        <div className="tk-token-head">
          {token.image ? (
            // biome-ignore lint/performance/noImgElement: a CoinGecko picture from an allowed host, shown small
            <img className="tk-logo" src={token.image} alt="" width={56} height={56} />
          ) : null}
          <div>
            <h1 className="tk-name">Packs for {token.symbol}</h1>
            <p className="tk-meta">
              {token.name} · Solana
              {report.priceUsd === undefined ? null : ` · $${Number(report.priceUsd.toPrecision(4))}`}
            </p>
          </div>
        </div>
        <p className="tk-mint">
          <span className="visually-hidden">Mint</span>
          <code>{token.mint}</code>
        </p>
      </div>
      <div className="tk-sides">
        <p>
          <Icon path="M3 6h17v14H3zM3 6l14-3v3m3 5h-6v4h6" />
          <span>
            Pay in <strong>USDC or a token you hold</strong>
          </span>
        </p>
        <p>
          <Icon path="M5 3h14v18H5zm0 4h14M5 17h14" />
          <span>
            {available ? "Sell your Card for" : "Sale destination"} <strong>{token.symbol}</strong>
          </span>
        </p>
        {report.swapsLive ? null : <p className="tk-note">Mainnet quotes · No swaps on devnet</p>}
      </div>
      <ShareToken key={shareUrl} url={shareUrl} />
    </section>
  );
}

/** The Packs a Player could open for one token, each Available, Limited or Unavailable with its reason. */
export function TokenPacksView({
  report,
  catalogue,
  chosen,
  onChoose,
  onOpen,
  filter,
  onFilter,
  onRefresh,
  shareUrl,
  refreshing = false,
}: {
  report: TokenPacksReport;
  catalogue?: Pack[];
  chosen?: string;
  onChoose: (code: string) => void;
  onOpen: (code: string) => void;
  filter: PackFilter;
  /** Changes one filter, keeping the other. */
  onFilter: (change: PackFilter) => void;
  onRefresh: () => void;
  shareUrl: string;
  refreshing?: boolean;
}) {
  const { franchises, prices } = packFilters(report.packs);
  const rows = useMemo(() => {
    const rank = { available: 0, limited: 1, unavailable: 2 };
    return filterRows(report.packs, filter).sort(
      (a, b) => rank[a.eligibility.state] - rank[b.eligibility.state],
    );
  }, [report.packs, filter]);
  const faces = useMemo(
    () => rows.map(({ code, name, price, franchise }) => ({ code, name, price, category: franchise })),
    [rows],
  );
  const index = Math.max(
    0,
    rows.findIndex((row) => row.code === chosen),
  );
  const row = rows[index];
  const pack = matchingPack(row, catalogue);

  return (
    <>
      <TokenStrip available={row?.eligibility.state === "available"} report={report} shareUrl={shareUrl} />
      {report.problem ? (
        <p className="tk-problem" role="status">
          {report.problem}
        </p>
      ) : null}
      {report.packs.length ? (
        <div className="tk-filters">
          <PackChips
            chips={[ALL, ...franchises]}
            chosen={filter.franchise ?? ALL.id}
            onChoose={(id) => onFilter({ franchise: id === ALL.id ? undefined : id })}
          />
          <PriceFilter prices={prices} value={filter.price} onChange={(price) => onFilter({ price })} />
        </div>
      ) : null}
      {row ? (
        <>
          <PackCarousel
            key={rows.map((r) => r.code).join(",")}
            packs={faces}
            index={index}
            onIndex={(i) => rows[i] && onChoose(rows[i].code)}
            onOpen={() => onOpen(row.code)}
            leaving={false}
          />
          <section className="tk-pack pack-info still" data-state={row.eligibility.state} aria-live="polite">
            <h2 className="pack-title">
              {row.name}
              <Button
                size="text"
                variant="quiet"
                className="pack-title-link"
                aria-label="See what's inside"
                onClick={() => onOpen(row.code)}
              >
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
                </svg>
              </Button>
            </h2>
            <div className="tk-verdict">
              <span className="tk-pack-price">{formatPrice(row.price)}</span>
              <span className="tk-state">{STATE_WORDS[row.eligibility.state]}</span>
            </div>
            <span className="tk-reason">{row.eligibility.reason}</span>
            {pack ? <PackFacts pack={pack} /> : null}
            {row.eligibility.state !== "unavailable" && (
              <Button variant="primary" href={mintPath(report.token.mint, row.code)}>
                Buy · {formatPrice(row.price)}
              </Button>
            )}
          </section>
        </>
      ) : report.packs.length ? (
        <p className="tk-empty">No Pack matches these filters.</p>
      ) : report.problem ? null : (
        <p className="tk-empty">No Packs are on sale right now.</p>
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

function matchingPack(row: TokenPackRow | undefined, catalogue: Pack[] | undefined) {
  return row && catalogue?.find((p) => p.code === row.code && p.price === row.price && p.name === row.name);
}

export function TokenPackDetails({
  row,
  catalogue,
  onClose,
}: {
  row?: TokenPackRow;
  catalogue?: Pack[];
  onClose: () => void;
}) {
  const pack = matchingPack(row, catalogue);
  return (
    <Dialog open={!!row} title={row?.name ?? "Pack details"} onClose={onClose}>
      {pack ? (
        <PackDetails pack={pack} />
      ) : (
        <p>Pack odds are unavailable right now. Try again in a moment.</p>
      )}
      <p>{row?.eligibility.reason}</p>
    </Dialog>
  );
}

export function PriceFilter({
  prices,
  value,
  onChange,
}: {
  prices: number[];
  value?: number;
  onChange: (price?: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className="price-filter" ref={box}>
      <Button
        size="chip"
        selected={value !== undefined}
        aria-label="Filter by price"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>{value === undefined ? "Any price" : formatPrice(value)}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </Button>
      {open ? (
        <fieldset className="price-menu">
          <legend className="visually-hidden">Pack price</legend>
          {[undefined, ...prices].map((price) => (
            <Button
              key={price ?? "any"}
              size="chip"
              variant="quiet"
              selected={price === value}
              onClick={() => {
                onChange(price);
                setOpen(false);
              }}
            >
              {price === undefined ? "Any price" : formatPrice(price)}
            </Button>
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}
