"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { niceName } from "@/lib/cardName";
import { mergeByKey } from "@/lib/mergePages";
import { TIERS, tierOf, tierStyle } from "@/lib/rarity";
import { timeAgo } from "@/lib/timeAgo";
import { GridSkeleton } from "./Skeletons";

type Item = {
  address: string;
  name: string;
  image?: string;
  insuredValue?: number;
  tier?: string;
  at?: string;
};
type PageBody = { items: Item[]; nextCursor?: string };

const pullKey = (i: Item) => `${i.address}|${i.at ?? ""}`;
const money = (v: number | undefined) =>
  v === undefined ? "" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

/**
 * A two-column grid of slab images, each with its tier on a corner, its name under it and its value. The first page
 * loads at once and the next pages as the Player reaches the end, through our own cached route.
 */
export function CardGrid({ code, view }: { code: string; view: "cards" | "pulls" }) {
  const [items, setItems] = useState<Item[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [state, setState] = useState<"loading" | "idle" | "done" | "failed">("loading");
  const asked = useRef<string | undefined>("start");
  const inflight = useRef<string | undefined>(undefined);
  const generation = useRef(0);

  const load = useCallback(
    async (after: string | undefined) => {
      const wanted = after ?? "start";
      const mine = generation.current;
      if (inflight.current === wanted) return; // the same page is already on its way
      inflight.current = wanted;
      asked.current = wanted;
      setState("loading");
      try {
        const qs = new URLSearchParams({ view });
        if (after) qs.set("cursor", after);
        const res = await fetch(`/api/packs/${encodeURIComponent(code)}?${qs}`);
        if (!res.ok) throw new Error("bad answer");
        const body = (await res.json()) as PageBody;
        if (mine !== generation.current) return; // another pack or list has taken over
        // A page that overlaps the one before, or a card the service lists twice, must not show a card twice.
        setItems((current) =>
          mergeByKey(after ? current : [], body.items, view === "pulls" ? pullKey : (i) => i.address),
        );
        setCursor(body.nextCursor);
        setState(body.nextCursor ? "idle" : "done");
      } catch {
        setState("failed");
      } finally {
        if (inflight.current === wanted) inflight.current = undefined;
      }
    },
    [code, view],
  );

  useEffect(() => {
    generation.current++;
    inflight.current = undefined;
    setItems([]);
    setCursor(undefined);
    void load(undefined);
  }, [load]);

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = end.current;
    if (!node || state !== "idle" || !cursor) return;
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && asked.current !== cursor) void load(cursor);
      },
      { rootMargin: "400px" },
    );
    watcher.observe(node);
    return () => watcher.disconnect();
  }, [state, cursor, load]);

  if (state === "failed" && items.length === 0) {
    return (
      <p className="muted grid-empty">
        Could not read this list.{" "}
        <button type="button" className="link" onClick={() => void load(undefined)}>
          Try again
        </button>
      </p>
    );
  }
  if (state === "loading" && items.length === 0) {
    // Retry asks for the first page again (the slow answer, if it ever comes, is ignored), instead of reloading the whole page.
    const retry = () => {
      generation.current++;
      inflight.current = undefined;
      void load(undefined);
    };
    return <GridSkeleton onRetry={retry} />;
  }
  if (state === "done" && items.length === 0) return <p className="muted grid-empty">Nothing to show yet.</p>;

  const now = new Date();
  return (
    <>
      <ul className="card-grid content-in">
        {items.map((item) => (
          <li
            key={view === "pulls" ? pullKey(item) : item.address}
            className="grid-card"
            data-address={item.address}
          >
            <div className="grid-slab">
              {item.image ? (
                // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
                <img src={item.image} alt="" loading="lazy" />
              ) : null}
              {item.tier ? <TierTag tier={item.tier} /> : null}
            </div>
            <span className="grid-name">{niceName(item.name)}</span>
            <span className="grid-value">
              {money(item.insuredValue)}
              {view === "pulls" && item.at ? (
                <span className="muted grid-time">{timeAgo(item.at, now)}</span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <div ref={end} className="grid-end">
        {state === "loading" && items.length > 0 ? <span className="muted">Loading</span> : null}
        {state === "failed" ? (
          <button type="button" className="btn secondary small" onClick={() => void load(cursor)}>
            Try again
          </button>
        ) : null}
        {state === "idle" ? (
          <button type="button" className="btn secondary small" onClick={() => void load(cursor)}>
            Show more
          </button>
        ) : null}
      </div>
    </>
  );
}

/** A pull's tier on the corner of its slab, in the tier's colour; a word that is not a known tier keeps the plain tag. */
function TierTag({ tier }: { tier: string }) {
  const key = tierOf(tier);
  return (
    <span className="tier-tag" style={key ? tierStyle(key) : undefined}>
      {key ? TIERS[key].name : tier.charAt(0).toUpperCase() + tier.slice(1)}
    </span>
  );
}
