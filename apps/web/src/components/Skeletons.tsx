import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { formatUsdc } from "@/lib/money";
import { TIER_KEYS } from "@/lib/packTiers";
import { TIERS, tierStyle } from "@/lib/rarity";
import { DEFAULT_SHAPE, type YoursSizes } from "@/lib/yoursShape";
import { shelfFold } from "@/lib/yoursShelves";
import { BackToCards } from "./BackToCards";
import { Button, buttonClass } from "./Button";
import { CardStage } from "./CardStage";
import { LitLight } from "./LitLight";
import { SaleSeal } from "./Seal";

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

const PLACES = ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"] as const;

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
      <div className="card-page-grid card-lit">
        <div className="owned-side">
          <CardStage>
            <div className="card-zoom inspect-slab">
              <div className="glow-slab has-ring">
                {known?.imageUrl ? (
                  // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
                  <img className="sk-slab known-slab" src={known.imageUrl} alt="" />
                ) : (
                  <Skeleton className="sk-slab" />
                )}
              </div>
            </div>
          </CardStage>
          <div className="owned-head">
            {known ? (
              <h1 className="card-title">{known.name}</h1>
            ) : (
              <h1 className="card-title sk-lines">
                <SkLine width="9em" />
              </h1>
            )}
            <p className="owned-grade">
              <SkLine width="8em" />
            </p>
          </div>
        </div>
        <div className="card-page-body owned-body">
          <section className="owned-sale">
            <div className="owned-sale-head">
              <span className="owned-sale-title">Buyback Price</span>
              <SkLine width="7em" />
            </div>
            <span
              className={buttonClass({ variant: "primary", className: "sale-row sk-btn" })}
              aria-hidden="true"
            >
              {"\u00a0"}
            </span>
            <span className={buttonClass({ className: "sale-row with-detail sk-btn" })} aria-hidden="true">
              <span className="btn-label">
                {known?.price !== undefined ? `Sell for ${formatUsdc(known.price)}` : "\u00a0"}
              </span>
            </span>
          </section>
          <dl className="owned-facts">
            <div>
              <dt>
                <SkLine width="9em" />
              </dt>
              <dd>
                <SkLine width="6em" />
              </dd>
            </div>
            <div>
              <dt>Insured value</dt>
              <dd>
                <SkLine width="4em" />
              </dd>
            </div>
          </dl>
          <section className="owned-section">
            <h2 className="block-title">
              <SkLine width="14em" />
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

/**
 * Your Cards while they load: the totals (with a chip per shelf when there are several), the unfinished Purchases' `banners` where the collection draws them (outside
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
          {shape.length > 1 && (
            <div className="yours-tokens">
              {PLACES.slice(0, shape.length).map((place) => (
                <span key={place} className="yours-token">
                  <SkLine width="6em" />
                </span>
              ))}
            </div>
          )}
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
              className="lit-cards"
              data-fold={shelfFold(cards)?.on}
              style={sizes?.cards[section] ? { height: sizes.cards[section], overflow: "hidden" } : undefined}
            >
              {PLACES.slice(0, shelfFold(cards)?.count)
                .slice(0, cards)
                .map((place) => (
                  <li key={place}>
                    <div className="lit lit-card">
                      <LitLight />
                      <div className="glow-slab lit-slab">
                        <Skeleton className="sk-slab" />
                      </div>
                      <span className="lit-text">
                        <span className="lit-name">
                          <SkLine width="4.2em" />
                        </span>
                        <span className="lit-grade">
                          <SkLine width="3em" />
                        </span>
                        <span className="lit-value">
                          <SkLine width="3.4em" />
                        </span>
                        <span className="lit-time">
                          <SkLine width="4.5em" />
                        </span>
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
