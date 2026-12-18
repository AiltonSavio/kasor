"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { displayName } from "@/lib/cardName";
import { type PackCardItem as Item, type PackView, packPagesRead } from "@/lib/data/packPages";
import { mergeByKey } from "@/lib/mergePages";
import { formatPrice } from "@/lib/packs";
import { TIERS, tierOf, tierStyle } from "@/lib/rarity";
import { timeAgo } from "@/lib/timeAgo";
import { Button } from "./Button";
import { InPlace } from "./InPlace";
import { GridSkeleton } from "./Skeletons";

const pullKey = (i: Item) => `${i.address}|${i.at ?? ""}`;
const VIEWS = {
  pulls: {
    heading: "Latest pulls",
    key: pullKey,
    empty: "No pulls yet. Be the first to rip this pack.",
    showsTime: true,
  },
  cards: {
    heading: "Possible pulls",
    key: (i: Item) => i.address,
    empty: "No cards to preview right now.",
    showsTime: false,
  },
};

function CardImage({ image }: { image: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!image || failed) return <span className="muted">Image unavailable</span>;
  // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
  return <img src={image} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

export function CardGrid({ code, view }: { code: string; view: PackView }) {
  const read = useInfiniteQuery(packPagesRead(code, view));
  const items =
    read.data?.pages.reduce<Item[]>((all, page) => mergeByKey(all, page.items, VIEWS[view].key), []) ?? [];

  if (read.isError && items.length === 0) {
    return (
      <div className="grid-empty">
        <InPlace because="screen">
          Could not read this list.{" "}
          <button type="button" className="link" onClick={() => void read.refetch()}>
            Try again
          </button>
        </InPlace>
      </div>
    );
  }
  if (read.isPending) return <GridSkeleton onRetry={() => void read.refetch({ cancelRefetch: true })} />;
  if (!read.hasNextPage && items.length === 0) return <p className="muted grid-empty">{VIEWS[view].empty}</p>;

  const now = new Date();
  return (
    <>
      <p className="muted inside-line">{VIEWS[view].heading} · Insured value</p>
      <ul className="card-grid content-in">
        {items.map((item) => (
          <li key={VIEWS[view].key(item)} className="grid-card" data-address={item.address}>
            <div className="grid-slab">
              <CardImage key={item.image} image={item.image} />
              {item.tier ? <TierTag tier={item.tier} /> : null}
            </div>
            <span className="grid-name">{displayName(item.name, item.fullName)}</span>
            <span className="grid-value">
              {item.insuredValue == null ? "Value unknown" : formatPrice(item.insuredValue)}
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
