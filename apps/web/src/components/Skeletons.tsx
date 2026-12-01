import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { NETWORK } from "@/lib/config";
import { TIER_KEYS } from "@/lib/packs";
import { TIERS, tierStyle } from "@/lib/rarity";
import { DEFAULT_SHAPE, type YoursSizes } from "@/lib/yoursShape";
import { BackToCards } from "./BackToCards";
import { Button, buttonClass } from "./Button";
import { CardStage } from "./CardStage";
import { PinnedBar } from "./PinnedBar";
import { SaleSeal } from "./Seal";
import { VaultStage } from "./VaultStage";

export const STILL_LOADING_MS = 8000;

/**
 * Every skeleton here is drawn inside the loaded screen's own containers and classes (`.carousel`, `.pack-info`,
 * `.odds-tile`, `.yours-row`, `.card-page-slab`, ...), so each block takes its size and place from the same rule as what
 * replaces it, at every width. A word becomes a `SkLine` inside the element that will hold it: the line box is the
 * element's own, so text and its skeleton are the same height. Nothing jumps when the data arrives (round 19).
 */

/** One block of a loading screen: the shape of what is coming, with a subtle shimmer (still under reduced motion). */
export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={className ? `sk ${className}` : "sk"} style={style} aria-hidden="true" />;
}

/**
 * A word or line of text still being read, as tall as the text of the element it sits in. Its wrapper is inline in a block and
 * becomes the item in a grid or flex parent; either way it holds a line box, so the height is the parent's line height.
 */
export function SkLine({ width, className }: { width: string; className?: string }) {
  return (
    <span className="sk-text">
      <Skeleton className={className ? `sk-line ${className}` : "sk-line"} style={{ width }} />
    </span>
  );
}

/** The info button that will sit after a line, as a round block of its size. */
function SkInfo() {
  return (
    <span className="info">
      <Skeleton className="info-btn sk-icon" />
    </span>
  );
}

/**
 * After about 8 s a skeleton says so in words, with a Retry: a shimmer that has stopped and says nothing reads as broken. It
 * lives only while the skeleton does, so the clock starts again with each load. It floats over the skeleton, so its arrival
 * moves nothing.
 */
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

/** Keys for repeated skeleton blocks, which have no identity but their place. */
const PLACES = ["p0", "p1", "p2", "p3", "p4", "p5"] as const;

/** A skeleton region: busy for assistive tech, with its "Still loading" note floating over it. */
function Busy({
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

/** A pack standing in its slot of the carousel, as `PackCarousel` places it. */
function PackSlot({ neighbour }: { neighbour?: boolean }) {
  return (
    <div className={neighbour ? "carousel-item sk-neighbour" : "carousel-item"}>
      <div className={neighbour ? "pack-lift" : "pack-lift selected"}>
        <div className="vault-case">
          <div className="vault-pack">
            <Skeleton className="sk-pack" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The four odds tiles of What's inside. */
function OddsSkeleton() {
  return (
    <div className="inside">
      <p className="muted inside-line">
        <SkLine width="8.5em" />
        <SkInfo />
      </p>
      <ul className="odds-tiles">
        {[0, 1, 2, 3].map((i) => (
          <li key={i} className="odds-tile">
            <span className="odds-name">
              <SkLine width="5em" />
            </span>
            <span className="odds-pct">
              <SkLine width="2em" />
            </span>
            <span className="odds-range">
              <SkLine width="6em" />
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The tabs under a pack, What's inside first, with its tiles and the first cards. */
function PackTabsSkeleton() {
  return (
    <section className="pack-tabs">
      <div className="tabs">
        <span className="tab on">
          <SkLine width="6.6em" />
        </span>
        <span className="tab">
          <SkLine width="6em" />
        </span>
      </div>
      <OddsSkeleton />
      <GridCards />
    </section>
  );
}

/** The pack's name, its one line of facts and the Rip button, in `.pack-info`. */
function PackInfoSkeleton() {
  return (
    <div className="pack-info">
      <h1 className="pack-title">
        <SkLine width="5em" />
      </h1>
      <p className="pack-facts">
        <SkLine width="18.5em" />
        <SkInfo />
      </p>
      <p className="pack-borrow">
        <SkLine width="17em" />
      </p>
      <RipButtonSkeleton />
    </div>
  );
}

/**
 * The first screen while the packs are read: the carousel with the spotlight on its centre pack and the next one peeking in,
 * the pack's name, facts and Rip button, then the tabs with their tiles and cards, all where they will be.
 */
export function PacksSkeleton({ onRetry }: { onRetry?: () => void } = {}) {
  return (
    <Busy label="Finding packs" onRetry={onRetry} className="sk-packs">
      <div className="chips-row" aria-hidden="true">
        <div className="chips">
          {[46, 104, 112, 100, 108].map((w) => (
            <Skeleton key={w} className="sk-chip" style={{ width: w }} />
          ))}
        </div>
      </div>
      <VaultStage className="carousel packs-free sk-carousel">
        <div className="carousel-viewport" aria-hidden="true">
          <PackSlot />
          <PackSlot neighbour />
        </div>
        <div className="dots" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={i === 0 ? "dot on" : "dot"} />
          ))}
        </div>
      </VaultStage>
      <PackInfoSkeleton />
      <PackTabsSkeleton />
    </Busy>
  );
}

/** The Rip button's block, as tall and as rounded as the button. */
function RipButtonSkeleton() {
  return (
    <span className={buttonClass({ variant: "primary", className: "rip sk-btn" })} aria-hidden="true">
      {"\u00a0"}
    </span>
  );
}

/**
 * A pack's own screen while it is read, in `.pack-page-main`'s order: name, facts, the info button beside them, the pack, the
 * tabs, and the pinned Rip bar.
 */
export function PackPageSkeleton() {
  return (
    <Busy label="Finding the pack" className="sk-pack-page">
      <h1 className="pack-title">
        <SkLine width="5em" />
      </h1>
      <p className="pack-facts">
        <SkLine width="18.5em" />
        <SkInfo />
      </p>
      <p className="pack-borrow">
        <SkLine width="17em" />
      </p>
      <VaultStage className="pack-stage" spotlight={false}>
        <div className="pack-page-art">
          <Skeleton className="sk-pack" />
        </div>
      </VaultStage>
      <div className="rip-hero">
        <RipButtonSkeleton />
      </div>
      <PackTabsSkeleton />
      <PinnedBar className="rip-bar">
        <RipButtonSkeleton />
      </PinnedBar>
    </Busy>
  );
}

/**
 * A Card's screen while it opens, in the owned Card's layout: the slab on its floor with the back arrow, the name (three
 * lines on a phone, two on a desktop), the set, grade and cert lines, the figure tiles, where the pull sits in its pack, the
 * Buyback Window, and the Borrow and Sell bar (pinned on a phone, in the column on a desktop).
 */
export function CardScreenSkeleton({ label, onRetry }: { label: string; onRetry?: () => void }) {
  return (
    <Busy label={label} onRetry={onRetry} className="card-page">
      <div className="card-page-grid">
        <CardStage>
          <div className="glow-slab has-ring">
            <Skeleton className="sk-slab" />
          </div>
        </CardStage>
        <div className="card-page-body owned-body">
          <div className="owned-head">
            <h1 className="card-title sk-lines">
              <SkLine width="15em" />
              <SkLine width="13em" />
              <SkLine width="11em" />
            </h1>
            <p className="muted card-set">
              <SkLine width="17em" />
            </p>
            <p className="owned-grade">
              <SkLine width="6em" />
            </p>
            {NETWORK === "mainnet" ? (
              // the cert line exists only on mainnet, where the number can be checked against PSA
              <p className="owned-cert">
                <SkLine width="7.5em" />
              </p>
            ) : null}
          </div>
          <div className="stat-row">
            <TileSkeleton icon />
            <TileSkeleton />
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
            <p className="standing">
              <SkLine width="18em" />
              <SkLine width="7em" />
            </p>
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

/**
 * A sold Card's screen while it opens (this browser remembers the sale): the slab on the stage, the title, the lines of the
 * sale's split (three after a Loan, one after a direct Sell) and Done.
 */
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

/** A small rounded tag ("Kept", "Long 5x", "80%") still to come, in the tag's own box. */
function PillSkeleton() {
  return (
    <span className="pill-tag sk sk-pill-tag" aria-hidden="true">
      {"\u00a0"}
    </span>
  );
}

/** A figure tile whose label and value are still being read; `icon` keeps room for a link icon beside the label. */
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
 * Your Cards while they are read: the three totals (their labels are known), then a section of rows, each with the slab's
 * thumbnail, a two-line name (Card names wrap), two lines under it, the tag and the figure in the row's own grid.
 */
export function YoursSkeleton({
  shape = DEFAULT_SHAPE,
  sizes,
}: {
  shape?: readonly number[];
  /** The list's own measured heights at this width, when known: the skeleton's boxes take them exactly. */
  sizes?: YoursSizes;
} = {}) {
  return (
    <Busy label="Reading your Cards" className="sk-yours">
      <div className="stat-row totals3" style={sizes ? { height: sizes.tiles } : undefined}>
        <TileSkeleton label="Cards value" />
        <TileSkeleton label="You owe" />
        <TileSkeleton label="Positions" />
      </div>
      {shape.map((rows, section) => (
        <section key={PLACES[section]} className="yours-section">
          <h2 className="yours-heading">
            <SkLine width="5.5em" />
          </h2>
          <ul
            className="yours-card"
            style={sizes?.cards[section] ? { height: sizes.cards[section], overflow: "hidden" } : undefined}
          >
            {PLACES.slice(0, rows).map((place) => (
              <li key={place}>
                <div className="yours-row">
                  <div className="glow-slab yours-thumb">
                    <Skeleton className="sk-slab" />
                  </div>
                  <span className="yours-text">
                    <span className="yours-name">
                      <SkLine width="7.5em" />
                      <SkLine width="4.5em" />
                    </span>
                    <span className="muted yours-sub">
                      <SkLine width="9em" />
                      <SkLine width="6em" />
                    </span>
                  </span>
                  <span className="yours-tag">
                    <PillSkeleton />
                  </span>
                  <span className="yours-result">
                    <span className="yours-pnl">
                      <SkLine width="3.5em" />
                    </span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </Busy>
  );
}

/** The cards of a grid, each a slab, a two-line name and a value, in `.grid-card`'s own boxes: two full rows at five across. */
function GridCards() {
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

/** The grid of cards under a pack while its first page is read. */
export function GridSkeleton({ onRetry }: { onRetry?: () => void } = {}) {
  return (
    <Busy label="Loading" className="sk-grid" {...(onRetry ? { onRetry } : {})}>
      <GridCards />
    </Busy>
  );
}

/** The chart area while a range or a market is read: the chart's own height, so it never collapses to nothing. */
export function ChartSkeleton({ overlay }: { overlay?: boolean } = {}) {
  return (
    <div className={overlay ? "ticket-chart sk-chart sk-overlay" : "ticket-chart sk-chart"} aria-busy="true">
      <Status>Loading the price history</Status>
      <StillLoading />
      <Skeleton className="sk-chart-box" />
    </div>
  );
}

/**
 * A split's page while it is read (ticket 77), in the layout it will have: the pack's name, the question and its status, the
 * pack on its stage with two seats on its orbit, the Share invite button and the steps.
 */
export function SplitPageSkeleton() {
  return (
    <Busy label="Reading the split" className="sk-split">
      <div className="split-head">
        <p className="split-pack-name">
          <SkLine width="8em" />
        </p>
        <h1 className="split-title">
          <SkLine width="9em" />
        </h1>
        <p className="split-status">
          <SkLine width="10em" />
        </p>
      </div>
      <div className="split-stage-block">
        <div className="seat-orbit">
          <div className="seat-orbit-pack">
            <VaultStage className="split-stage" spotlight={false}>
              <div className="split-pack-art">
                <Skeleton className="sk-pack" />
              </div>
            </VaultStage>
          </div>
          <Skeleton className="sk-orbit-seat top" />
          <Skeleton className="sk-orbit-seat bottom" />
        </div>
      </div>
      <div className="split-side">
        <span
          className={buttonClass({ variant: "primary", className: "split-invite sk-btn" })}
          aria-hidden="true"
        >
          {" "}
        </span>
        <div className="split-steps">
          <SkLine width="9em" />
          <SkLine width="6em" />
          <SkLine width="14em" />
        </div>
      </div>
    </Busy>
  );
}
