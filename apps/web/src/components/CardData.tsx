"use client";

import { useEffect, useState } from "react";
import { factSources } from "@/lib/factSources";

type Fact = { label: string; value: string; source: string; href?: string };

/** What is known about the Card beyond its slab and price; nothing is drawn until the server has facts for it. */
export function CardData({ card }: { card: string }) {
  const [facts, setFacts] = useState<Fact[]>([]);
  useEffect(() => {
    let alive = true;
    fetch(`/api/cards/${card}/data`)
      .then((r) => (r.ok ? (r.json() as Promise<{ facts: Fact[] }>) : undefined))
      .then((body) => alive && body && setFacts(body.facts))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [card]);
  if (facts.length === 0) return null;
  const sources = factSources(facts);
  return (
    <section className="card-data" aria-label="About this Card">
      <dl>
        {facts.map((f, i) => (
          <div key={f.label} className="fact">
            <dt className="fact-label">{f.label}</dt>
            <dd className="fact-value">
              {f.href ? (
                <a href={f.href} target="_blank" rel="noreferrer">
                  {f.value}
                </a>
              ) : (
                f.value
              )}
            </dd>
            {sources.own[i] ? <dd className="fact-source">{sources.own[i]}</dd> : null}
          </div>
        ))}
      </dl>
      {sources.common ? <p className="fact-from">From {sources.common}</p> : null}
    </section>
  );
}
