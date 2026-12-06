"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { displayName } from "@/lib/cardName";
import { mergeByKey } from "@/lib/mergePages";
import { TIERS, tierOf, tierStyle } from "@/lib/rarity";
import { timeAgo } from "@/lib/timeAgo";
import { Button } from "./Button";
import { GridSkeleton } from "./Skeletons";

type Item = {
  address: string;
  name: string;
  fullName?: string;
  image?: string;
  insuredValue?: number;
  tier?: string;
  at?: string;
};
type PageBody = { items: Item[]; nextCursor?: string };

const pullKey = (i: Item) => `${i.address}|${i.at ?? ""}`;
const VIEWS = {
  pulls: { key: pullKey, empty: "No pulls yet. Be the first to rip this pack.", showsTime: true },
  cards: { key: (i: Item) => i.address, empty: "Nothing to show yet.", showsTime: false },
};
const money = (v: number | undefined) =>
  v === undefined ? "" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export function CardGrid({ code, view }: { code: string; view: "cards" | "pulls" }) {
  const [items, setItems] = useState<Item[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [state, setState] = useState<"loading" | "idle" | "done" | "failed">("loading");
  const inflight = useRef<string | undefined>(undefined);
  const generation = useRef(0);

  const load = useCallback(
    async (after: string | undefined) => {
      const wanted = after ?? "start";
      const mine = generation.current;
      if (inflight.current === wanted) return;
      inflight.current = wanted;
      setState("loading");
      try {
        const qs = new URLSearchParams({ view });
        if (after) qs.set("cursor", after);
        const res = await fetch(`/api/packs/${encodeURIComponent(code)}?${qs}`, { cache: "no-cache" });
        if (!res.ok) throw new Error("bad answer");
        const body = (await res.json()) as PageBody;
        if (mine !== generation.current) return;
        setItems((current) => mergeByKey(after ? current : [], body.items, VIEWS[view].key));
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
    const retry = () => {
      generation.current++;
      inflight.current = undefined;
      void load(undefined);
    };
    return <GridSkeleton onRetry={retry} />;
  }
  if (state === "done" && items.length === 0) return <p className="muted grid-empty">{VIEWS[view].empty}</p>;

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
        {state === "loading" && items.length > 0 ? <span className="muted">Loading</span> : null}
        {state === "failed" ? (
          <Button size="small" onClick={() => void load(cursor)}>
            Try again
          </Button>
        ) : null}
        {state === "idle" ? (
          <Button size="small" onClick={() => void load(cursor)}>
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
