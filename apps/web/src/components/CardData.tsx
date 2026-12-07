"use client";

import { useQuery } from "@tanstack/react-query";
import { cardDataRead } from "@/lib/data/cards";
import { factSources } from "@/lib/factSources";

type Fact = { label: string; value: string; source: string; href?: string };

export function CardData({ card }: { card: string }) {
  const facts: Fact[] = useQuery(cardDataRead(card)).data?.facts ?? [];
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
