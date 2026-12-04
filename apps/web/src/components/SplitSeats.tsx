"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getMySplits } from "@/lib/packSplit/client";
import type { SeatedSplit } from "@/lib/packSplit/types";
import { seatRow } from "@/lib/packSplit/view";
import { splitPath } from "@/lib/routes";
import { SplitIcon } from "./SplitIcon";
import { splitRipSeen } from "./SplitRip";

const READ_EVERY_MS = 15_000;

/** On Your Cards: one row per split the Player holds an answer in, each leading back to it. */
export function SplitSeats({ owner }: { owner: string }) {
  const [read, setRead] = useState<{ owner: string; splits: SeatedSplit[]; now: number }>();
  useEffect(() => {
    let live = true;
    const once = () =>
      getMySplits(owner).then(
        (splits) => live && setRead({ owner, splits, now: Math.floor(Date.now() / 1000) }),
        () => undefined,
      );
    void once();
    const timer = setInterval(once, READ_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [owner]);
  if (read?.owner !== owner) return null;
  return <SplitSeatRows splits={read.splits} owner={owner} now={read.now} watched={splitRipSeen} />;
}

export function SplitSeatRows({
  splits,
  owner,
  now,
  watched,
}: {
  splits: readonly SeatedSplit[];
  owner: string;
  now: number;
  watched: (split: string) => boolean;
}) {
  const rows = splits.flatMap(({ split, pack }) => {
    const row = seatRow(split, owner, now, watched(split.address));
    return row
      ? [
          {
            ...row,
            address: split.address,
            pack: pack ?? "Pack Split",
            icon: split.question ?? ("tier" as const),
          },
        ]
      : [];
  });
  if (rows.length === 0) return null;
  return (
    <ul className="yours-card split-seat-rows" aria-label="Your Pack Splits">
      {rows.map((row) => (
        <li key={row.address}>
          <Link className="split-seat-row" href={splitPath(row.address)}>
            <SplitIcon name={row.icon} size={24} />
            <span className="split-seat-row-text">
              <span className="split-seat-row-pack">{row.pack}</span>
              <span className="split-seat-row-answer">{row.answer}</span>
            </span>
            <span className="split-seat-row-line">{row.line}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
