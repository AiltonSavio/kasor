"use client";

import { useQuery } from "@tanstack/react-query";
import { unfinishedCheckout } from "@/lib/checkout/tokenJourney";
import { tokenCheckoutsOfRead } from "@/lib/data/checkout";
import { YoursBanner } from "../YoursBanner";

/** Her token checkouts that wait for a step, each with the way back into it: a closed tab loses none of them. */
export function UnfinishedCheckouts({ wallet }: { wallet: string }) {
  const { data } = useQuery(tokenCheckoutsOfRead(wallet));
  const lines = (data ?? []).flatMap((s) => {
    const line = unfinishedCheckout(s);
    return line ? [{ id: s.id, ...line }] : [];
  });
  if (lines.length === 0) return null;
  return (
    <div className="yours-banners">
      {lines.map((l) => (
        <YoursBanner key={l.id} href={l.href}>
          {l.text}
        </YoursBanner>
      ))}
    </div>
  );
}
