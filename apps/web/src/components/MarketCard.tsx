"use client";

import type { ReactNode } from "react";
import { closesCountdown } from "@/lib/pm/bets";
import { MARKET_CHIPS, type MarketCategory, type MarketChip, marketDisplay } from "@/lib/pm/display";
import { type Market, type PmSide, yesPrice } from "@/lib/pm/market";
import { Button } from "./Button";
import { PackFace } from "./PackArt";

/** A price in whole cents, as the list shows it. */
const wholeCents = (price: number) => `${Math.round(price * 100)}¢`;

/** The Yes chance as a whole percent; a market at the edge still reads as a chance, never as a certainty. */
export function chancePercent(price: number): string {
  const percent = Math.round(price * 100);
  if (percent < 1) return "<1%";
  if (percent > 99) return ">99%";
  return `${percent}%`;
}

/** How many pouches each category is pictured with (Kasor's own $25 pouch, as the approved mockup): one for sales in dollars, a stack for a count of packs. */
const POUCHES: Record<Exclude<MarketCategory, "other">, number> = { sales: 1, packs: 3 };

/** A market's picture: its category's pouches, or the seal for a market no template wrote. */
export function MarketPicture({ category }: { category: MarketCategory }) {
  if (category === "other")
    return (
      <span className="mk-pic mk-pic-other" aria-hidden="true">
        {/* biome-ignore lint/performance/noImgElement: the static seal, sized by its container */}
        <img className="mk-seal" src="/brand/kasor-seal-brass.svg" alt="" draggable={false} />
      </span>
    );
  return (
    <span className={`mk-pic mk-pic-${category}`} aria-hidden="true">
      {Array.from({ length: POUCHES[category] }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical pouches in a fixed order
        <PackFace key={i} className="mk-pouch" src="/packs/pack-25.webp" price={25} />
      ))}
    </span>
  );
}

const GLYPHS: Record<Exclude<MarketChip, "all">, string[]> = {
  closing: ["M12 7v5l3 2", "M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0z"],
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

/** The filters over the list: All, then each chip with its glyph, brass when chosen. On a phone the row scrolls sideways. */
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

/**
 * A market in the list (mockup L2r): its picture, short title, the Yes chance in large figures, Yes and No with their prices,
 * and one quiet line with its closing time. The first card of the list leads, larger. Tapping the card opens its bet; tapping
 * Yes or No opens it with that side chosen. `children` is the bet, shown inside the card when it is open on a phone.
 */
export function MarketCard({
  market,
  now,
  lead,
  on,
  expanded,
  busy,
  onOpen,
  onSide,
  children,
}: {
  market: Market;
  now: number;
  lead: boolean;
  /** The market whose bet is open, here or in the panel beside the list. */
  on: boolean;
  /** Whether the card is a disclosure (a phone) and its bet is open inside it. Undefined in a wide window. */
  expanded: boolean | undefined;
  busy: boolean;
  onOpen: () => void;
  onSide: (side: PmSide) => void;
  children?: ReactNode;
}) {
  const { short, category } = marketDisplay(market, now);
  const yes = yesPrice(market, now);
  return (
    <li className={["mk", lead ? "lead" : "", on ? "on" : ""].filter(Boolean).join(" ")}>
      <button type="button" className="mk-open" aria-expanded={expanded} disabled={busy} onClick={onOpen}>
        <MarketPicture category={category} />
        <span className="mk-title">{short}</span>
        <span className="mk-meta">Closes in {closesCountdown(market.end, now)}</span>
      </button>
      <span className="mk-odds">
        <span className="mk-chance">{chancePercent(yes)}</span>
        <span className="mk-chance-word">chance</span>
      </span>
      <div className="mk-sides">
        {(["yes", "no"] as const).map((side) => (
          <Button
            key={side}
            variant={side === "yes" ? "up" : "down"}
            size="small"
            disabled={busy}
            onClick={() => onSide(side)}
          >
            {side === "yes" ? "Yes" : "No"} {wholeCents(side === "yes" ? yes : 1 - yes)}
          </Button>
        ))}
      </div>
      {children}
    </li>
  );
}
