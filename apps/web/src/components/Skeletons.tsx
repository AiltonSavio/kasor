import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { NETWORK } from "@/lib/config";
import { formatUsdc } from "@/lib/money";
import { TIER_KEYS } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import { DEFAULT_SHAPE, type YoursSizes } from "@/lib/yoursShape";
import { BackToCards } from "./BackToCards";
import { Button, buttonClass } from "./Button";
import { CardStage } from "./CardStage";
import { PinnedBar } from "./PinnedBar";
import { SaleSeal } from "./Seal";
import { Tile } from "./Tile";

export const STILL_LOADING_MS = 8000;

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={className ? `sk ${className}` : "sk"} style={style} aria-hidden="true" />;
}

export function SkLine({ width, className }: { width: string; className?: string }) {
  return (
    <span className="sk-text">
      <Skeleton className={className ? `sk-line ${className}` : "sk-line"} style={{ width }} />
    </span>
  );
}

export function SkInfo() {
  return (
    <span className="info">
      <Skeleton className="info-btn sk-icon" />
    </span>
  );
}

function StillLoading({ onRetry }: { onRetry?: () => void }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), STILL_LOADING_MS);
    return () => clearTimeout(t);
  }, []);
  if (!late) return null;
  return (
    <p className="sk-still" role="status">
      Still loading
      <Button variant="quiet" size="text" onClick={onRetry ?? (() => window.location.reload())}>
        Retry
      </Button>
    </p>
  );
}

const Status = ({ children }: { children: string }) => (
  <span className="visually-hidden" role="status">
    {children}
  </span>
);

const PLACES = ["p0", "p1", "p2", "p3", "p4", "p5"] as const;

export function Busy({
  label,
  onRetry,
  className,
  children,
}: {
  label: string;
  onRetry?: () => void;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={`sk-region ${className}`} aria-busy="true">
      <Status>{label}</Status>
      <StillLoading {...(onRetry ? { onRetry } : {})} />
      {children}
    </div>
  );
}

/** A Card's screen while it is read. `known`: the Card's name, picture and Buyback Price, when known already. */
export function CardScreenSkeleton({
  label,
  onRetry,
  known,
}: {
  label: string;
  onRetry?: () => void;
  known?: { name: string; imageUrl?: string | undefined; price?: bigint | undefined };
}) {
  return (
    <Busy label={label} onRetry={onRetry} className="card-page">
      <div className="card-page-grid">
        <CardStage>
          <div className="glow-slab has-ring">
            {known?.imageUrl ? (
              // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
              <img className="sk-slab known-slab" src={known.imageUrl} alt="" />
            ) : (
              <Skeleton className="sk-slab" />
            )}
          </div>
        </CardStage>
        <div className="card-page-body owned-body">
          <div className="owned-head">
            {known ? (
              <h1 className="card-title">{known.name}</h1>
            ) : (
              <h1 className="card-title sk-lines">
                <SkLine width="15em" />
                <SkLine width="13em" />
                <SkLine width="11em" />
              </h1>
            )}
            <p className="muted card-set">
              <SkLine width="17em" />
            </p>
            <p className="owned-grade">
              <SkLine width="6em" />
            </p>
            {NETWORK === "mainnet" ? (
              <p className="owned-cert">
                <SkLine width="7.5em" />
              </p>
            ) : null}
          </div>
          <div className="stat-row">
            <TileSkeleton icon />
            {known?.price !== undefined ? (
              <Tile label="Buyback Price" value={formatUsdc(known.price)} />
            ) : (
              <TileSkeleton />
            )}
            <TileSkeleton wide />
          </div>
          <section className="owned-section">
            <h2 className="block-title">
              <SkLine width="14em" />
              <SkInfo />
            </h2>
            <div className="tier-tiles">
              {TIER_KEYS.map((tier) => (
                <div key={tier} className="tier-tile" style={tierStyle(tier)}>
                  <span className="tier-tile-top">
                    <span className="tier-tile-name">{TIERS[tier].name}</span>
                    <PillSkeleton />
                  </span>
                  <span className="muted">
                    <SkLine width="6em" />
                  </span>
                </div>
              ))}
            </div>
          </section>
          <div className="stat-tile wide window-tile">
            <span className="stat-label">Buyback Window</span>
            <span className="countdown cd-large">
              <span className="cd-figure">
                <span className="cd-time">
                  <SkLine width="3.6em" />
                </span>
              </span>
              <span className="cd-bar" />
            </span>
          </div>
          <PinnedBar className="action-bar">
            <span
              className={buttonClass({ variant: "primary", className: "two-line sk-btn" })}
              aria-hidden="true"
            >
              {"\u00a0"}
              <span className="sub">{"\u00a0"}</span>
            </span>
            <div className="owned-quiet-row">
              <span className={buttonClass({ className: "sk-btn" })} aria-hidden="true">
                {"\u00a0"}
              </span>
            </div>
          </PinnedBar>
        </div>
      </div>
    </Busy>
  );
}

export function SoldSkeleton({ lines }: { lines: 1 | 3 }) {
  return (
    <Busy label="Opening your Card" className="screen rcpt-screen sold-receipt">
      <BackToCards />
      <div className="sold-layout">
        <div className="rcpt-slab">
          <Skeleton className="sk-slab" />
          <SaleSeal />
        </div>
        <div className="sold-details">
          <div className="rcpt-title">
            <h1 className="title">
              <SkLine width="4em" />
            </h1>
            <p className="rcpt-name">
              <SkLine width="10em" />
            </p>
          </div>
          <div className="rcpt-panel">
            <dl className="rcpt-rows">
              {PLACES.slice(0, lines).map((place) => (
                <div key={place} className="rcpt-row">
                  <dt className="rcpt-label">
                    <SkLine width="5em" />
                  </dt>
                  <dd className="rcpt-value">
                    <SkLine width="3.5em" />
                  </dd>
                </div>
              ))}
            </dl>
            <span className="rcpt-link">
              <SkLine width="7em" />
            </span>
          </div>
          <div className="actions">
            <span className={buttonClass({ variant: "primary", className: "sk-btn" })} aria-hidden="true">
              {"\u00a0"}
            </span>
          </div>
        </div>
      </div>
    </Busy>
  );
}

function PillSkeleton() {
  return (
    <span className="pill-tag sk sk-pill-tag" aria-hidden="true">
      {"\u00a0"}
    </span>
  );
}

function TileSkeleton({ wide, label, icon }: { wide?: boolean; label?: string; icon?: boolean }) {
  return (
    <div className={wide ? "stat-tile wide" : "stat-tile"}>
      <span className="stat-label">
        {label ?? <SkLine width="6em" />}
        {icon ? <Skeleton className="explorer-icon sk-icon" /> : null}
      </span>
      <span className="stat-value">
        <SkLine width="4.5em" />
      </span>
    </div>
  );
}

/**
 * Your Cards while they load: the totals, the unfinished Purchases' `banners` where the collection draws them (outside
 * the busy region, as they can be acted on already), then a shelf per count in `shape`.
 */
export function YoursSkeleton({
  shape = DEFAULT_SHAPE,
  sizes,
  banners,
}: {
  shape?: readonly number[];
  sizes?: YoursSizes;
  banners?: ReactNode;
} = {}) {
  return (
    <>
      <Busy label="Reading your Cards" className="sk-yours">
        <div className="yours-totals" style={sizes ? { height: sizes.tiles } : undefined}>
          <p className="yours-worth">
            <SkLine width="5em" />
          </p>
          <ul className="yours-tokens">
            <li className="yours-token">
              <SkLine width="12em" />
            </li>
          </ul>
        </div>
      </Busy>
      {banners}
      <div className="sk-region sk-yours" aria-hidden="true">
        {shape.map((cards, section) => (
          <section key={PLACES[section]} className="shelf">
            <h2 className="shelf-head">
              <SkLine width="6em" />
            </h2>
            <ul
              className="shelf-cards"
              style={sizes?.cards[section] ? { height: sizes.cards[section], overflow: "hidden" } : undefined}
            >
              {PLACES.slice(0, cards).map((place) => (
                <li key={place}>
                  <div className="shelf-card">
                    <div className="glow-slab shelf-slab">
                      <Skeleton className="sk-slab" />
                    </div>
                    <span className="shelf-text">
                      <SkLine width="7.5em" />
                      <SkLine width="3em" />
                      <SkLine width="4em" />
                      <SkLine width="8em" />
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

export function GridCards() {
  return (
    <ul className="card-grid">
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => (
        <li key={i} className="grid-card">
          <div className="grid-slab">
            <Skeleton className="sk-fill" />
          </div>
          <span className="grid-name">
            <SkLine width="92%" />
            <br />
            <SkLine width="58%" />
          </span>
          <span className="grid-value">
            <SkLine width="3.2em" />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function GridSkeleton({ onRetry }: { onRetry?: () => void } = {}) {
  return (
    <Busy label="Loading" className="sk-grid" {...(onRetry ? { onRetry } : {})}>
      <GridCards />
    </Busy>
  );
}

export function ChartSkeleton({ overlay }: { overlay?: boolean } = {}) {
  return (
    <div className={overlay ? "ticket-chart sk-chart sk-overlay" : "ticket-chart sk-chart"} aria-busy="true">
      <Status>Loading the price history</Status>
      <StillLoading />
      <Skeleton className="sk-chart-box" />
    </div>
  );
}
