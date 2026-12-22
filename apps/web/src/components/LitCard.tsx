"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { tileName } from "@/lib/cardName";
import type { PositionState } from "@/lib/position";
import { preloadCard } from "@/lib/preload";
import { cardPath } from "@/lib/routes";
import { useKeptPicture } from "@/lib/useKeptPicture";
import type { YoursRow } from "@/lib/yoursSections";
import { GlowSlab } from "./GlowSlab";
import { LitLight } from "./LitLight";
import { usePreload } from "./usePreload";
import { useViewer } from "./useViewer";

function ClockIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
      <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 4.5V8l2.25 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** A Card's clock. `state` colours it: its last day, or a Deadline that passed. */
export function LitTime({
  state,
  clock = true,
  children,
}: {
  state?: string;
  clock?: boolean;
  children: ReactNode;
}) {
  return (
    <span className="lit-time" data-state={state}>
      {clock ? <ClockIcon /> : null}
      <span>{children}</span>
    </span>
  );
}

/** One of the wallet's Cards on Your Cards: a panel lit by the Card's own picture, its slab rising over the edge. */
export function LitCard({
  row,
  glow,
  value,
  lines,
  children,
}: {
  row: YoursRow;
  glow?: PositionState;
  value: ReactNode;
  /** What a Loan or a trade adds, one `lit-line` each. */
  lines?: ReactNode;
  /** Under the value: what else is said of the Card, and its clock. */
  children?: ReactNode;
}) {
  const viewer = useViewer();
  const preload = usePreload((client, screens, { fingerDown }) =>
    preloadCard(client, screens, row.card, viewer, { fingerDown }),
  );
  const picture = useKeptPicture(row.card) ?? row.imageUrl;
  const { name, grade: named } = tileName(row.name);
  const grade = (row.kind === "owned" ? row.grade : undefined) ?? named;
  return (
    <li>
      <Link
        className="lit lit-card"
        data-yours-card=""
        href={cardPath(row.card)}
        prefetch={false}
        {...preload}
      >
        <LitLight art={picture} />
        <GlowSlab card={row.card} url={row.imageUrl} name={row.name} state={glow} className="lit-slab" hero />
        <span className="lit-text">
          <span className="lit-name" title={row.name}>
            {name}
          </span>
          {grade ? <span className="lit-grade">{grade}</span> : null}
          {lines ? <span className="lit-lines">{lines}</span> : null}
          <span className="lit-value">{value}</span>
          {children}
        </span>
      </Link>
    </li>
  );
}
