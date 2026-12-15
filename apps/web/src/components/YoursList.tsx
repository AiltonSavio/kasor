"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { WINDOW_SECS } from "@/lib/config";
import { formatCountdown } from "@/lib/live";
import { formatOwed, formatOwedCents, formatUsdc } from "@/lib/money";
import { readOwnedSort, saveOwnedSort } from "@/lib/ownedSort";
import { pnlText, positionState, positionWord } from "@/lib/position";
import { preloadCard, preloadScreen } from "@/lib/preload";
import { betPath, cardPath } from "@/lib/routes";
import type { Run } from "@/lib/yoursRuns";
import {
  type BetRow,
  buildSections,
  type LooseBetRow,
  OWNED_SORTS,
  type OwnedRow,
  type OwnedSort,
  type PerpRow,
  sortOwned,
  type YoursRow,
} from "@/lib/yoursSections";
import { Button } from "./Button";
import { Countdown } from "./Countdown";
import { GlowSlab } from "./GlowSlab";
import { MarketLogo } from "./MarketLogo";
import { Pill } from "./Pill";
import { Tile } from "./Tile";
import { usePreload } from "./usePreload";
import { useViewer } from "./useViewer";

function Frame({
  row,
  glow,
  sub,
  tag,
  result,
  href,
}: {
  row: YoursRow;
  href?: string;
  glow?: "profit" | "loss" | "flat";
  sub?: React.ReactNode;
  tag: React.ReactNode;
  result: React.ReactNode;
}) {
  const viewer = useViewer();
  const preload = usePreload((client, screens, { fingerDown }) =>
    href ? preloadScreen(screens, href) : preloadCard(client, screens, row.card, viewer, { fingerDown }),
  );
  return (
    <li>
      <Link
        className="yours-row"
        data-yours-card=""
        href={href ?? cardPath(row.card)}
        prefetch={false}
        {...preload}
      >
        <GlowSlab
          card={row.card}
          url={row.imageUrl}
          name={row.name}
          state={glow}
          className="yours-thumb"
          hero
        />
        <span className="yours-text">
          <span className="yours-name" title={row.name}>
            {row.name}
          </span>
          {sub ? <span className="muted yours-sub">{sub}</span> : null}
        </span>
        <span className="yours-tag">{tag}</span>
        <span className="yours-result">{result}</span>
      </Link>
    </li>
  );
}

export function PnlText({ pnl }: { pnl: bigint }) {
  const t = pnlText(pnl);
  return (
    <span className={`yours-pnl tone-${t.state}`}>
      <span className="visually-hidden">{t.word} </span>
      {t.amount}
    </span>
  );
}

function OwedLine({ owed, deadline, now }: { owed: bigint; deadline: bigint | undefined; now: bigint }) {
  const left = deadline === undefined ? undefined : formatCountdown(deadline - now);
  const tail =
    left === undefined
      ? ""
      : /^\d/.test(left)
        ? `\u00a0·\u00a0${left.replaceAll(" ", "\u00a0")}`
        : ` · ${left}`;
  return <span className="yours-sub-line">{`You owe\u00a0${formatOwed(owed)}${tail}`}</span>;
}

function Perp({ row, now }: { row: PerpRow; now: bigint }) {
  return (
    <Frame
      row={row}
      glow={positionState(row.pnl)}
      sub={
        <>
          <span className="yours-sub-line">
            <MarketLogo market={row.market} size={20} /> {row.market}
          </span>
          <OwedLine owed={row.owed} deadline={row.deadline} now={now} />
        </>
      }
      tag={<Pill tone={row.side === "long" ? "profit" : "loss"}>{positionWord(row.side, row.leverage)}</Pill>}
      result={<PnlText pnl={row.pnl} />}
    />
  );
}

function Bet({ row, now }: { row: BetRow; now: bigint }) {
  return (
    <Frame
      row={row}
      glow={row.pnl === undefined ? undefined : positionState(row.pnl)}
      sub={
        <>
          <span className="yours-sub-line">{row.question}</span>
          <OwedLine owed={row.owed} deadline={row.deadline} now={now} />
        </>
      }
      tag={<Pill tone={row.outcome.tone}>{row.outcome.label}</Pill>}
      result={<BetResult pnl={row.pnl} reading={row.reading} />}
    />
  );
}

export function BetResult({ pnl, reading }: { pnl: bigint | undefined; reading: boolean }) {
  if (pnl !== undefined) return <PnlText pnl={pnl} />;
  return reading ? (
    <span className="yours-pnl tone-flat">
      <span className="visually-hidden">Reading the marks of the bet </span>…
    </span>
  ) : null;
}

function LooseBet({ row }: { row: LooseBetRow }) {
  return (
    <Frame
      row={row}
      href={betPath(row)}
      glow={row.pnl === undefined ? undefined : positionState(row.pnl)}
      sub={
        <>
          {row.question} · {row.status}
        </>
      }
      tag={<Pill tone={row.outcome.tone}>{row.outcome.label}</Pill>}
      result={<BetResult pnl={row.pnl} reading={row.reading} />}
    />
  );
}

function Owned({ row }: { row: OwnedRow }) {
  const ends = row.windowEndsAt ? Math.floor(row.windowEndsAt.getTime() / 1000) : undefined;
  return (
    <Frame
      row={row}
      sub={
        <span className="yours-owned-sub">
          {row.grade ? <span className="grade-badge">{row.grade}</span> : null}
          <span className="yours-state">
            {row.owed !== undefined
              ? `Repay ${formatOwed(row.owed)}${row.deadline !== undefined ? ` by ${formatDeadline(row.deadline)}` : ""}`
              : (row.status ?? "Kept")}
          </span>
        </span>
      }
      tag={
        ends !== undefined ? (
          <Countdown kind="window" endsAt={ends} startsAt={ends - WINDOW_SECS} size="row" />
        ) : null
      }
      result={<span className="yours-pnl tone-flat">{row.unpriced ? "—" : formatUsdc(row.value)}</span>}
    />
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

/** A row that stands for one Card: a trade, a bet or a Card held. */
export type CardRow = Exclude<YoursRow, LooseBetRow>;

function CardRowOf({ row, now }: { row: CardRow; now: bigint }) {
  return row.kind === "perp" ? (
    <Perp row={row} now={now} />
  ) : row.kind === "bet" ? (
    <Bet row={row} now={now} />
  ) : (
    <Owned row={row} />
  );
}

const owedOf = (row: CardRow) => (row.kind === "owned" ? (row.owed ?? 0n) : row.owed);

/** A run: the Card on loan first, then the Cards its money ripped, each in its own row, under what they sum to. */
type FanNavigation = { members: ReadonlySet<string>; select: (card: string) => void };
function RunSection({ cards, now, fan }: { cards: CardRow[]; now: bigint; fan?: FanNavigation }) {
  const owed = cards.reduce((sum, row) => sum + owedOf(row), 0n);
  const first = cards
    .flatMap((row) => (row.deadline === undefined ? [] : [row.deadline]))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
  const id = `sec-run-${cards[0]?.card}`;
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
      <ul className="yours-card">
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
  const rowOf = (card: string) => all.find((r): r is CardRow => r.kind !== "loose-bet" && r.card === card);
  const shownRuns = runs.flatMap((run) => {
    const cards = run.cards.flatMap((card) => {
      const row = rowOf(card);
      return row ? [row] : [];
    });
    return cards.length > 1 ? [cards] : [];
  });
  const inRun = new Set(shownRuns.flat().map((r) => r.card));
  const rows = all.filter((r) => r.kind === "loose-bet" || (!inRun.has(r.card) && !fan?.members.has(r.card)));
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
            <ul className={fan ? "yours-card" : "yours-card stagger"}>
              {shown.map((row) =>
                row.kind === "loose-bet" ? (
                  <LooseBet key={`${row.card}:${row.loanNumber}`} row={row} />
                ) : (
                  <CardRowOf key={row.card} row={row} now={now} />
                ),
              )}
            </ul>
          </section>
        );
      })}
    </>
  );
}
