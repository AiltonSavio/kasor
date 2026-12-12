"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { tokenCheckoutsOfRead } from "@/lib/data/checkout";

/** Her token checkouts that wait for a step, each with the way back into it: a closed tab loses none of them. */
export function UnfinishedCheckouts({ wallet }: { wallet: string }) {
  const { data } = useQuery(tokenCheckoutsOfRead(wallet));
  const lines = (data ?? []).flatMap((s) => {
    const line = unfinishedCheckout(s);
    return line ? [{ id: s.id, ...line }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <section className="yours-section" aria-labelledby="sec-checkouts">
      <h2 id="sec-checkouts" className="yours-heading">
        Unfinished checkouts<span className="yours-count">{lines.length}</span>
      </h2>
      {lines.map((l) => (
        <p key={l.id} className="muted">
          {l.text} <Link href={l.href}>Continue</Link>
        </p>
      ))}
    </section>
  );
}
