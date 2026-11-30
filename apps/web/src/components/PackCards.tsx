"use client";

import { useEffect, useState } from "react";
import { displayName } from "@/lib/cardName";

type Row = {
  address: string;
  name: string;
  fullName?: string;
  image?: string;
  insuredValue?: number;
  tier?: string;
  at?: string;
};
type Contents = { cards: Row[]; pulls: Row[] };

const money = (v: number | undefined) =>
  v === undefined ? "" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

function CardRows({ title, rows }: { title: string; rows: Row[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="inside">
      <h2 className="inside-title">{title}</h2>
      <ul className="card-rows">
        {rows.map((row) => (
          <li key={row.address} className="card-row static">
            {row.image ? (
              // biome-ignore lint/performance/noImgElement: Collector Crypt's own card image
              <img className="card-thumb" src={row.image} alt="" loading="lazy" />
            ) : (
              <span className="card-thumb" />
            )}
            <span className="card-row-text">
              <span className="card-row-name">{displayName(row.name, row.fullName)}</span>
              <span className="muted">{row.tier ? row.tier[0]?.toUpperCase() + row.tier.slice(1) : ""}</span>
            </span>
            <span className="card-row-value">{money(row.insuredValue)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The cards this machine holds (highest value first) and its latest pulls, as Collector Crypt lists them. */
export function PackCards({ code }: { code: string }) {
  const [contents, setContents] = useState<Contents>();
  useEffect(() => {
    let alive = true;
    fetch(`/api/packs/${encodeURIComponent(code)}`)
      .then((r) => (r.ok ? (r.json() as Promise<Contents>) : undefined))
      .then((c) => alive && setContents(c))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [code]);
  if (!contents) return null;
  return (
    <>
      <CardRows title="Top cards in this pack" rows={contents.cards} />
      <CardRows title="Latest pulls" rows={contents.pulls.slice(0, 5)} />
    </>
  );
}
