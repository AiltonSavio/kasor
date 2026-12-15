"use client";

import Link from "next/link";
import { tileName } from "@/lib/cardName";
import { countdown } from "@/lib/countdown";
import { formatCents, USDC_DECIMALS } from "@/lib/money";
import { preloadCard } from "@/lib/preload";
import { cardPath } from "@/lib/routes";
import type { OwnedRow } from "@/lib/yoursSections";
import { type Shelf, type ShelfTokens, shelfKey, shelfName } from "@/lib/yoursShelves";
import { GlowSlab } from "./GlowSlab";
import { Num } from "./Num";
import { TokenAmount } from "./TokenAmount";
import { TokenMark } from "./TokenMark";
import { usePreload } from "./usePreload";
import { useViewer } from "./useViewer";

function ClockIcon() {
  return (
    <svg className="shelf-clock" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5V8l2.25 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function TimeLeft({ endsAt, now }: { endsAt: Date | undefined; now: bigint }) {
  if (!endsAt) return null;
  const c = countdown({ endsAt: Math.floor(endsAt.getTime() / 1000), now: Number(now), kind: "window" });
  if (c.state === "ended") return <span className="shelf-left shelf-left-ended">Selling closed</span>;
  return (
    <span className={`shelf-left shelf-left-${c.state}`}>
      <ClockIcon /> {c.time} left to sell
    </span>
  );
}

function ShelfCard({
  row,
  token,
  tokens,
  now,
}: {
  row: OwnedRow;
  token: Shelf["token"];
  tokens: ShelfTokens;
  now: bigint;
}) {
  const viewer = useViewer();
  const preload = usePreload((client, screens, { fingerDown }) =>
    preloadCard(client, screens, row.card, viewer, { fingerDown }),
  );
  const known = token ? tokens[token] : undefined;
  const about =
    !row.unpriced && known?.priceUsd && known.priceUsd > 0
      ? BigInt(Math.round(Number(row.value) / known.priceUsd))
      : undefined;
  // USDC's base units over a price in dollars count the token in the same millionths.
  const aboutDecimals = USDC_DECIMALS;
  const { name: title, grade: named } = tileName(row.name);
  const grade = row.grade ?? named;
  return (
    <li>
      <Link className="shelf-card" data-yours-card="" href={cardPath(row.card)} prefetch={false} {...preload}>
        <GlowSlab card={row.card} url={row.imageUrl} name={row.name} className="shelf-slab" hero />
        <span className="shelf-text">
          <span className="shelf-name" title={row.name}>
            {title}
          </span>
          {grade ? <span className="shelf-grade">{grade}</span> : null}
          <span className="shelf-value">{row.unpriced ? "—" : <Num value={formatCents(row.value)} />}</span>
          {about !== undefined && known ? (
            <span className="shelf-about">
              about <TokenAmount amount={about} decimals={aboutDecimals} token={known} />
            </span>
          ) : null}
          <TimeLeft endsAt={row.windowEndsAt} now={now} />
        </span>
      </Link>
    </li>
  );
}

/** Carla's kept Cards, a shelf per token she bought them for, then a USDC shelf. */
export function YoursShelves({
  shelves,
  tokens,
  now,
}: {
  shelves: Shelf[];
  tokens: ShelfTokens;
  now: bigint;
}) {
  return (
    <>
      {shelves.map((shelf) => {
        const id = `shelf-${shelfKey(shelf.token)}`;
        return (
          <section key={id} className="shelf" aria-labelledby={id}>
            <h2 id={id} className="shelf-head">
              <TokenMark token={shelf.token} tokens={tokens} size={26} />
              <span className="shelf-title">{shelfName(shelf.token, tokens)}</span>
              <span className="shelf-total">
                <Num value={formatCents(shelf.value)} />
              </span>
            </h2>
            <ul className="shelf-cards stagger">
              {shelf.cards.map((row) => (
                <ShelfCard key={row.card} row={row} token={shelf.token} tokens={tokens} now={now} />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
