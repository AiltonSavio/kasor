"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { hexToRgb } from "@/lib/carousel";
import { getMySplits } from "@/lib/packSplit/reads";
import { viewerToken } from "@/lib/packSplit/seatToken";
import type { SeatedSplit } from "@/lib/packSplit/types";
import { seatRow } from "@/lib/packSplit/view";
import { accentFor, type Pack } from "@/lib/packs";
import { splitPath } from "@/lib/routes";
import { splitRipSeen } from "@/lib/splitRipSeen";
import { PackArt } from "./PackArt";
import { useTokenSeal } from "./useTokenSeal";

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

function SeatPack({ pack, token }: { pack: Pack; token: string | undefined }) {
  const { seal } = useTokenSeal(token);
  return <PackArt pack={pack} accent={accentFor(pack.price)} {...seal} />;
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
    return row ? [{ ...row, address: split.address, pack, token: viewerToken(split, owner) }] : [];
  });
  if (rows.length === 0) return null;
  return (
    <ul className="split-seat-rows" aria-label="Your Pack Splits">
      {rows.map((row) => (
        <li key={row.address}>
          <Link
            className="split-seat-row"
            href={splitPath(row.address)}
            style={
              {
                "--split-accent": hexToRgb(accentFor(row.pack?.price ?? 25)).join(" "),
              } as React.CSSProperties
            }
          >
            <span className="split-card-light" aria-hidden="true" />
            <span className="split-seat-row-pack" aria-hidden="true">
              {row.pack ? <SeatPack pack={row.pack} token={row.token} /> : null}
            </span>
            <span className="split-seat-row-text">
              <span className="split-seat-row-name">{row.pack?.name ?? "Pack Split"}</span>
              <span className="split-seat-row-answer">Your answer: {row.answer}</span>
              <span className="split-seat-row-line">{row.line}</span>
            </span>
            <span className="split-seat-row-go" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M5 12h14M13 6l6 6-6 6"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
