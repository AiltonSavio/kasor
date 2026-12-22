"use client";

import { countdown } from "@/lib/countdown";
import { formatCents, USDC_DECIMALS } from "@/lib/money";
import type { OwnedRow } from "@/lib/yoursSections";
import { type Shelf, type ShelfTokens, shelfFold, shelfId, shelfName } from "@/lib/yoursShelves";
import { Button } from "./Button";
import { LitCard, LitTime } from "./LitCard";
import { Num } from "./Num";
import { TokenAmount } from "./TokenAmount";
import { TokenMark } from "./TokenMark";
import { useOpenShelves } from "./useOpenShelves";

function TimeLeft({ endsAt, now }: { endsAt: Date | undefined; now: bigint }) {
  if (!endsAt) return null;
  const c = countdown({ endsAt: Math.floor(endsAt.getTime() / 1000), now: Number(now), kind: "window" });
  if (c.state === "ended") return <LitTime clock={false}>Selling closed</LitTime>;
  return (
    <LitTime state={c.state}>
      {c.time}
      <span className="visually-hidden"> left to sell</span>
    </LitTime>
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
  const known = token ? tokens[token] : undefined;
  const about =
    !row.unpriced && known?.priceUsd && known.priceUsd > 0
      ? BigInt(Math.round(Number(row.value) / known.priceUsd))
      : undefined;
  // USDC's base units over a price in dollars count the token in the same millionths.
  const aboutDecimals = USDC_DECIMALS;
  return (
    <LitCard row={row} value={row.unpriced ? "—" : <Num value={formatCents(row.value)} />}>
      {about !== undefined && known ? (
        <span className="lit-about">
          about <TokenAmount amount={about} decimals={aboutDecimals} token={known} />
        </span>
      ) : null}
      <TimeLeft endsAt={row.windowEndsAt} now={now} />
    </LitCard>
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
  const { isOpen, open } = useOpenShelves();
  return (
    <>
      {shelves.map((shelf) => {
        const id = shelfId(shelf.token);
        const fold = isOpen(id) ? undefined : shelfFold(shelf.cards.length);
        return (
          <section key={id} className="shelf" aria-labelledby={id}>
            <h2 id={id} className="shelf-head">
              <TokenMark token={shelf.token} tokens={tokens} size={26} />
              <span className="shelf-title">{shelfName(shelf.token, tokens)}</span>
              <span className="shelf-total">
                <Num value={formatCents(shelf.value)} />
              </span>
            </h2>
            <ul className="lit-cards stagger" data-fold={fold?.on}>
              {shelf.cards.slice(0, fold?.count).map((row) => (
                <ShelfCard key={row.card} row={row} token={shelf.token} tokens={tokens} now={now} />
              ))}
            </ul>
            {fold ? (
              <Button className="shelf-more" data-fold={fold.on} onClick={() => open(id)}>
                Show all {shelf.cards.length}
              </Button>
            ) : null}
          </section>
        );
      })}
    </>
  );
}
