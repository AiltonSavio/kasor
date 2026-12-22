"use client";

import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { countdown } from "@/lib/countdown";
import { formatCountdown } from "@/lib/live";
import { formatCents, formatOwed, formatOwedCents } from "@/lib/money";
import { readOwnedSort, saveOwnedSort } from "@/lib/ownedSort";
import { pnlText, positionState, positionWord } from "@/lib/position";
import type { Run } from "@/lib/yoursRuns";
import {
  buildSections,
  OWNED_SORTS,
  type OwnedRow,
  type OwnedSort,
  type PerpRow,
  sortOwned,
  type YoursRow,
} from "@/lib/yoursSections";
import { Button } from "./Button";
import { LitCard, LitTime } from "./LitCard";
import { Tile } from "./Tile";

export function PnlText({ pnl }: { pnl: bigint }) {
  const t = pnlText(pnl);
  return (
    <span className={`yours-pnl tone-${t.state}`}>
      <span className="visually-hidden">{t.word} </span>
      {t.amount}
    </span>
  );
}

function Owes({ owed }: { owed: bigint }) {
  return (
    <span className="lit-line">
      <span>You owe</span> <span>{formatOwed(owed)}</span>
    </span>
  );
}

function ToRepay({ deadline, now }: { deadline: bigint | undefined; now: bigint }) {
  if (deadline === undefined) return null;
  const left = formatCountdown(deadline - now);
  return /^\d/.test(left) ? <LitTime>{left} to repay</LitTime> : <LitTime state="passed">{left}</LitTime>;
}

function Perp({ row, now }: { row: PerpRow; now: bigint }) {
  return (
    <LitCard
      row={row}
      glow={positionState(row.pnl)}
      value={formatCents(row.value)}
      lines={
        <>
          <span className="lit-line">
            <span>
              {row.market} {positionWord(row.side, row.leverage)}
            </span>{" "}
            <PnlText pnl={row.pnl} />
          </span>
          <Owes owed={row.owed} />
        </>
      }
    >
      <ToRepay deadline={row.deadline} now={now} />
    </LitCard>
  );
}

function Owned({ row, now }: { row: OwnedRow; now: bigint }) {
  const ends = row.windowEndsAt ? Math.floor(row.windowEndsAt.getTime() / 1000) : undefined;
  const window =
    ends === undefined ? undefined : countdown({ endsAt: ends, now: Number(now), kind: "window" });
  return (
    <LitCard
      row={row}
      value={row.unpriced ? "—" : formatCents(row.value)}
      lines={row.owed === undefined ? undefined : <Owes owed={row.owed} />}
    >
      {row.owed === undefined ? <span className="lit-note">{row.status ?? "Kept"}</span> : null}
      <ToRepay deadline={row.owed === undefined ? undefined : row.deadline} now={now} />
      {window ? (
        <LitTime state={window.state} clock={window.state !== "ended"}>
          {window.state === "ended" ? (
            "Selling closed"
          ) : (
            <>
              {window.time}
              <span className="visually-hidden"> left to sell</span>
            </>
          )}
        </LitTime>
      ) : null}
    </LitCard>
  );
}

function SortControl({ sort, onSort }: { sort: OwnedSort; onSort: (sort: OwnedSort) => void }) {
  return (
    <label className="owned-sort">
      <span className="visually-hidden">Sort Owned Cards</span>
      <select value={sort} onChange={(e) => onSort(e.target.value as OwnedSort)}>
        {OWNED_SORTS.map((s) => (
          <option key={s.key} value={s.key}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function CardRowOf({ row, now }: { row: YoursRow; now: bigint }) {
  return row.kind === "perp" ? <Perp row={row} now={now} /> : <Owned row={row} now={now} />;
}

const owedOf = (row: YoursRow) => (row.kind === "owned" ? (row.owed ?? 0n) : row.owed);

/** A run: the Card on loan first, then the Cards its money ripped, each in its own row, under what they sum to. */
type FanNavigation = { members: ReadonlySet<string>; select: (card: string) => void };
function RunSection({ cards, now, fan }: { cards: YoursRow[]; now: bigint; fan?: FanNavigation }) {
  const owed = cards.reduce((sum, row) => sum + owedOf(row), 0n);
  const first = cards
    .flatMap((row) => (row.deadline === undefined ? [] : [row.deadline]))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
  const id = runId(cards);
  return (
    <section className="yours-section yours-run" aria-labelledby={id}>
      <h2 id={id} className="yours-heading">
        Run · {cards.length} packs
      </h2>
      <div className="stat-row totals3">
        <Tile label="Cards held" value={cards.length} />
        <Tile label="You owe" value={formatOwedCents(owed)} />
        <Tile label="First Deadline" value={first === undefined ? "—" : formatDeadline(first)} />
      </div>
      <ul className="lit-cards">
        {cards.map((row, i) =>
          fan?.members.has(row.card) ? (
            <li key={row.card}>
              <Button variant="quiet" onClick={() => fan.select(row.card)}>
                {row.name} ↑
              </Button>
            </li>
          ) : (
            <CardRowOf
              key={row.card}
              row={
                i > 0 && row.kind === "owned" && row.owed === undefined && row.status === undefined
                  ? { ...row, status: "Yours, no Loan" }
                  : row
              }
              now={now}
            />
          ),
        )}
      </ul>
    </section>
  );
}

const runId = (cards: readonly YoursRow[]) => `sec-run-${cards[0]?.card}`;

/** The runs with more than one of these Cards, each Card's row in the run's order. */
function runRows(rows: readonly YoursRow[], runs: readonly Run[]): YoursRow[][] {
  const byCard = new Map(rows.map((row) => [row.card, row]));
  return runs
    .map((run) =>
      run.cards.flatMap((card) => {
        const row = byCard.get(card);
        return row ? [row] : [];
      }),
    )
    .filter((cards) => cards.length > 1);
}

/** The lists `YoursList` draws, in order: its headings' ids and titles, for the links to them. */
export function lentLists(rows: readonly YoursRow[], runs: readonly Run[]) {
  const inRuns = runRows(rows, runs);
  const taken = new Set(inRuns.flat().map((row) => row.card));
  return [
    ...inRuns.map((cards) => ({ id: runId(cards), title: "Run", cards })),
    ...buildSections(rows.filter((row) => !taken.has(row.card))).sections.map((section) => ({
      id: `sec-${section.key}`,
      title: section.title,
      cards: section.rows,
    })),
  ];
}

export function YoursList({
  rows: all,
  now,
  runs = [],
  fan,
}: {
  rows: YoursRow[];
  now: bigint;
  runs?: Run[];
  fan?: FanNavigation;
}) {
  const shownRuns = runRows(all, runs);
  const inRun = new Set(shownRuns.flat().map((r) => r.card));
  const rows = all.filter((r) => !inRun.has(r.card) && !fan?.members.has(r.card));
  const { sections } = buildSections(rows);
  const [sort, setSort] = useState<OwnedSort>("newest");
  useEffect(() => setSort(readOwnedSort()), []);
  const choose = (next: OwnedSort) => {
    setSort(next);
    saveOwnedSort(next);
  };
  return (
    <>
      {shownRuns.map((cards) => (
        <RunSection key={cards[0]?.card} cards={cards} now={now} fan={fan} />
      ))}
      {sections.map((section) => {
        const isOwned = section.key === "owned";
        const shown = isOwned
          ? sortOwned(
              section.rows.filter((r): r is OwnedRow => r.kind === "owned"),
              sort,
            )
          : section.rows;
        return (
          <section key={section.key} className="yours-section" aria-labelledby={`sec-${section.key}`}>
            <div className="yours-heading-row">
              <h2 id={`sec-${section.key}`} className="yours-heading">
                {section.title}
                <span className="yours-count">{section.rows.length}</span>
              </h2>
              {isOwned && shown.length > 1 ? <SortControl sort={sort} onSort={choose} /> : null}
            </div>
            <ul className={fan ? "lit-cards" : "lit-cards stagger"}>
              {shown.map((row) => (
                <CardRowOf key={row.card} row={row} now={now} />
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}
