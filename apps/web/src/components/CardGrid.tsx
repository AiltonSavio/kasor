"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { displayName } from "@/lib/cardName";
import { type PackCardItem as Item, type PackView, packPagesRead } from "@/lib/data/packPages";
import { mergeByKey } from "@/lib/mergePages";
import { TIERS, tierOf, tierStyle } from "@/lib/rarity";
import { timeAgo } from "@/lib/timeAgo";
import { Button } from "./Button";
import { GridSkeleton } from "./Skeletons";

const pullKey = (i: Item) => `${i.address}|${i.at ?? ""}`;
const VIEWS = {
  pulls: { key: pullKey, empty: "No pulls yet. Be the first to rip this pack.", showsTime: true },
  cards: { key: (i: Item) => i.address, empty: "Nothing to show yet.", showsTime: false },
};
const money = (v: number | undefined) =>
  v === undefined ? "" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function CardGrid({ code, view }: { code: string; view: PackView }) {
  const read = useInfiniteQuery(packPagesRead(code, view));
  const items =
    read.data?.pages.reduce<Item[]>((all, page) => mergeByKey(all, page.items, VIEWS[view].key), []) ?? [];

  if (read.isError && items.length === 0) {
    return (
      <p className="muted grid-empty">
        Could not read this list.{" "}
        <button type="button" className="link" onClick={() => void read.refetch()}>
          Try again
        </button>
      </p>
    );
  }
  if (read.isPending) return <GridSkeleton onRetry={() => void read.refetch({ cancelRefetch: true })} />;
  if (!read.hasNextPage && items.length === 0) return <p className="muted grid-empty">{VIEWS[view].empty}</p>;

  const now = new Date();
  return (
    <>
      <ul className="card-grid content-in">
        {items.map((item) => (
          <li key={VIEWS[view].key(item)} className="grid-card" data-address={item.address}>
            <div className="grid-slab">
              {item.image ? (
                // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
                <img src={item.image} alt="" loading="lazy" />
              ) : null}
              {item.tier ? <TierTag tier={item.tier} /> : null}
            </div>
            <span className="grid-name">{displayName(item.name, item.fullName)}</span>
            <span className="grid-value">
              {money(item.insuredValue)}
              {VIEWS[view].showsTime && item.at ? (
                <span className="muted grid-time">{timeAgo(item.at, now)}</span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <div className="grid-end">
        {read.isFetchingNextPage ? <span className="muted">Loading</span> : null}
        {read.isFetchNextPageError && !read.isFetchingNextPage ? (
          <Button size="small" onClick={() => void read.fetchNextPage()}>
            Try again
          </Button>
        ) : null}
        {read.hasNextPage && !read.isFetchingNextPage && !read.isFetchNextPageError ? (
          <Button size="small" onClick={() => void read.fetchNextPage()}>
            Show more
          </Button>
        ) : null}
      </div>
    </>
  );
}

function TierTag({ tier }: { tier: string }) {
  const key = tierOf(tier);
  return (
    <span className="tier-tag" style={key ? tierStyle(key) : undefined}>
      {key ? TIERS[key].name : tier.charAt(0).toUpperCase() + tier.slice(1)}
    </span>
  );
}
