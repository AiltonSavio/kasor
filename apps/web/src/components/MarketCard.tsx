"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { preloadMarket } from "@/lib/data/markets";
import { closesCountdown } from "@/lib/pm/bets";
import { MARKET_CHIPS, type MarketCategory, type MarketChip, marketDisplay } from "@/lib/pm/display";
import { type Market, type PmSide, sidePrice, yesPrice } from "@/lib/pm/market";
import { VENUE_CHIP } from "@/lib/pm/outside";
import { marketPath } from "@/lib/routes";
import { Button } from "./Button";
import { usePreload } from "./usePreload";

export const wholeCents = (price: number) => `${Math.round(price * 100)}¢`;

export function chancePercent(price: number): string {
  const percent = Math.round(price * 100);
  if (percent < 1) return "<1%";
  if (percent > 99) return ">99%";
  return `${percent}%`;
}

const artKind = (art: string) => (art.endsWith(".svg") ? "seal" : "subject");

/** A market's picture: on a card it is the background; on a market's screen and in its sheet it is a round thumbnail. */
export function MarketPicture({
  category,
  art,
  className,
}: {
  category: MarketCategory;
  art: string;
  className?: string;
}) {
  return (
    <span className={`mk-pic mk-pic-${category} ${className ?? ""}`.trim()} aria-hidden="true">
      {/* biome-ignore lint/performance/noImgElement: static art, sized by its container */}
      <img
        className={`mk-art mk-art-${artKind(art)}`}
        src={art}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
      />
    </span>
  );
}

/** The chip that marks a market of an outside Venue by its source. */
export function VenueChip() {
  return <span className="mk-venue">{VENUE_CHIP}</span>;
}

const GLYPHS: Record<Exclude<MarketChip, "all">, string[]> = {
  closing: ["M12 7v5l3 2", "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0z"],
  events: ["M4.5 6.5h15v13h-15z", "M4.5 10.5h15", "M8.5 4v4M15.5 4v4", "M15.5 16h.01"],
  sales: ["M3.5 12.5l8-8H20v8.5l-8 8z", "M15.5 8.5h.01"],
  packs: ["M7 3.5h10l-.6 2v13l.6 2H7l.6-2v-13z", "M8 9h8"],
  new: ["M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z", "M18.5 16.5v4M16.5 18.5h4"],
};

export function ChipGlyph({ chip }: { chip: Exclude<MarketChip, "all"> }) {
  return (
    <svg className="chip-glyph" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {GLYPHS[chip].map((d) => (
        <path
          key={d}
          d={d}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
}

export function MarketChips({
  chosen,
  onChoose,
}: {
  chosen: MarketChip;
  onChoose: (chip: MarketChip) => void;
}) {
  return (
    <div className="chips-row mk-chips" role="toolbar" aria-label="Filter markets">
      <div className="chips">
        {MARKET_CHIPS.map((c) => (
          <Button
            key={c.id}
            size="chip"
            selected={c.id === chosen}
            aria-pressed={c.id === chosen}
            onClick={() => onChoose(c.id)}
          >
            {c.id === "all" ? null : <ChipGlyph chip={c.id} />}
            <span>{c.label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}

export function MarketCardFace({
  title,
  category,
  art,
  venue,
  end,
  now,
}: {
  title: string;
  category: MarketCategory;
  art: string;
  venue?: ReactNode;
  end: number;
  now: number;
}) {
  return (
    <>
      <MarketPicture category={category} art={art} />
      <span className="mk-title">
        {venue}
        {title}
      </span>
      <span className="mk-meta">Closes in {closesCountdown(end, now)}</span>
    </>
  );
}

/** A market as a card. It links to the market's screen, or with `onOpen` (the trade ticket) chooses it in place. */
export function MarketCard({
  market,
  now,
  lead,
  onOpen,
  disabled,
}: {
  market: Market;
  now: number;
  lead: boolean;
  onOpen?: (side?: PmSide) => void;
  disabled?: boolean;
}) {
  const { short, category, art } = marketDisplay(market, now);
  const yes = yesPrice(market, now);
  const path = marketPath(market.market);
  const face = (
    <MarketCardFace
      title={short}
      category={category}
      art={art}
      venue={market.outside && <VenueChip />}
      end={market.end}
      now={now}
    />
  );
  return (
    <li className={lead ? "mk lead" : "mk"}>
      {onOpen ? (
        <button type="button" className="mk-open" disabled={disabled} onClick={() => onOpen()}>
          {face}
        </button>
      ) : (
        <MarketLink address={market.market}>{face}</MarketLink>
      )}
      <span className="mk-odds">
        <span className="mk-chance">{chancePercent(yes)}</span>
        <span className="mk-chance-word">chance</span>
      </span>
      <div className="mk-sides">
        {(["yes", "no"] as const).map((side) => {
          const words = `${side === "yes" ? "Yes" : "No"} ${wholeCents(sidePrice(market, side, now))}`;
          const variant = side === "yes" ? "up" : "down";
          return onOpen ? (
            <Button
              key={side}
              variant={variant}
              size="small"
              disabled={disabled}
              onClick={() => onOpen(side)}
            >
              {words}
            </Button>
          ) : (
            <Button key={side} variant={variant} size="small" href={`${path}?side=${side}`}>
              {words}
            </Button>
          );
        })}
      </div>
    </li>
  );
}

/** A market's link, its screen and data preloaded once it has been in view a moment or a finger goes down on it. */
function MarketLink({ address, children }: { address: string; children: ReactNode }) {
  const preload = usePreload((client, screens) => preloadMarket(client, screens, address));
  return (
    <Link className="mk-open" href={marketPath(address)} prefetch={false} {...preload}>
      {children}
    </Link>
  );
}
