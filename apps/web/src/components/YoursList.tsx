"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatDeadline } from "@/lib/borrow";
import { WINDOW_SECS } from "@/lib/config";
import { formatCountdown } from "@/lib/live";
import { formatOwed, formatUsdc } from "@/lib/money";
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
import { Countdown } from "./Countdown";
import { GlowSlab } from "./GlowSlab";
import { MarketLogo } from "./MarketLogo";
import { Pill } from "./Pill";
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
      <Link className="yours-row" href={href ?? cardPath(row.card)} prefetch={false} {...preload}>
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

function PnlText({ pnl }: { pnl: bigint }) {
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

function BetResult({ pnl, reading }: { pnl: bigint | undefined; reading: boolean }) {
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
      result={<span className="yours-pnl tone-flat">{formatUsdc(row.value)}</span>}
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

export function YoursList({ rows: all, now, runs = [] }: { rows: YoursRow[]; now: bigint; runs?: Run[] }) {
  const inRun = new Set(runs.flatMap((run) => [run.loanCard, ...run.ripped]));
  const rows = all.filter((r) => r.kind === "loose-bet" || !inRun.has(r.card));
  const { sections } = buildSections(rows);
  const owned = (card: string) => all.find((r): r is OwnedRow => r.kind === "owned" && r.card === card);
  const [sort, setSort] = useState<OwnedSort>("newest");
  useEffect(() => setSort(readOwnedSort()), []);
  const choose = (next: OwnedSort) => {
    setSort(next);
    saveOwnedSort(next);
  };
  return (
    <>
      {runs.map((run) => {
        const loan = owned(run.loanCard);
        const ripped = run.ripped.flatMap((card) => {
          const row = owned(card);
          return row ? [{ ...row, status: "Yours, no Loan" }] : [];
        });
        if (!loan) return null;
        const id = `sec-run-${run.loanCard}`;
        return (
          <section key={id} className="yours-section yours-run" aria-labelledby={id}>
            <h2 id={id} className="yours-heading">
              Run · {1 + ripped.length} packs
            </h2>
            <ul className="yours-card">
              <Owned row={loan} />
              {ripped.map((row) => (
                <Owned key={row.card} row={row} />
              ))}
            </ul>
          </section>
        );
      })}
      {sections.map((section) => {
        const owned = section.key === "owned";
        const shown = owned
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
              {owned && shown.length > 1 ? <SortControl sort={sort} onSort={choose} /> : null}
            </div>
            <ul className="yours-card stagger">
              {shown.map((row) =>
                row.kind === "perp" ? (
                  <Perp key={row.card} row={row} now={now} />
                ) : row.kind === "bet" ? (
                  <Bet key={row.card} row={row} now={now} />
                ) : row.kind === "loose-bet" ? (
                  <LooseBet key={`${row.card}:${row.loanNumber}`} row={row} />
                ) : (
                  <Owned key={row.card} row={row} />
                ),
              )}
            </ul>
          </section>
        );
      })}
    </>
  );
}
