"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { timeAgo } from "@/lib/timeAgo";

type Item = {
  address: string;
  name: string;
  image?: string;
  insuredValue?: number;
  tier?: string;
  at?: string;
};
type PageBody = { items: Item[]; nextCursor?: string };

const money = (v: number | undefined) =>
  v === undefined ? "" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const tierName = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * A two-column grid of slab images, each with its tier on a corner, its name under it and its value. The first page
 * loads at once and the next pages as the Player reaches the end, through our own cached route.
 */
export function CardGrid({ code, view }: { code: string; view: "cards" | "pulls" }) {
  const [items, setItems] = useState<Item[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [state, setState] = useState<"loading" | "idle" | "done" | "failed">("loading");
  const asked = useRef<string | undefined>("start");

  const load = useCallback(
    async (after: string | undefined) => {
      asked.current = after ?? "start";
      setState("loading");
      try {
        const qs = new URLSearchParams({ view });
        if (after) qs.set("cursor", after);
        const res = await fetch(`/api/packs/${encodeURIComponent(code)}?${qs}`);
        if (!res.ok) throw new Error("bad answer");
        const body = (await res.json()) as PageBody;
        setItems((current) => (after ? [...current, ...body.items] : body.items));
        setCursor(body.nextCursor);
        setState(body.nextCursor ? "idle" : "done");
      } catch {
        setState("failed");
      }
    },
    [code, view],
  );

  useEffect(() => {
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
  if (state === "done" && items.length === 0) return <p className="muted grid-empty">Nothing to show yet.</p>;

  const now = new Date();
  return (
    <>
      <ul className="card-grid">
        {items.map((item) => (
          <li key={item.address} className="grid-card">
            <div className="grid-slab">
              {item.image ? (
                // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
                <img src={item.image} alt="" loading="lazy" />
              ) : null}
              {item.tier ? <span className={`tier-tag tier-${item.tier}`}>{tierName(item.tier)}</span> : null}
            </div>
            <span className="grid-name">{item.name}</span>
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
        {state === "loading" ? <span className="muted">Loading</span> : null}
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
