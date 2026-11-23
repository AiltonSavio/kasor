"use client";

import { useEffect, useState } from "react";

type Fact = { label: string; value: string };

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
  return (
    <section className="card-data" aria-label="About this Card">
      <dl>
        {facts.map((f) => (
          <div key={f.label} className="b-row">
            <dt className="b-label">{f.label}</dt>
            <dd className="b-value">{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
