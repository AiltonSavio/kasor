import Link from "next/link";
import { windowLeft } from "@/lib/cardData";
import { formatCountdown } from "@/lib/live";
import { MARKETS } from "@/lib/markets";
import { formatUsdc } from "@/lib/money";
import { pnlText, positionState, positionWord } from "@/lib/position";
import { cardPath } from "@/lib/routes";
import { type BetRow, buildSections, type OwnedRow, type PerpRow, type YoursRow } from "@/lib/yoursSections";
import { GlowSlab } from "./GlowSlab";
import { Sparkline } from "./Sparkline";

function Direction({ side }: { side: "long" | "short" }) {
  return (
    <svg className="dir" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d={side === "long" ? "M12 19V5M6 11l6-6 6 6" : "M12 5v14M6 13l6 6 6-6"}
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Frame({
  row,
  glow,
  children,
  aside,
}: {
  row: YoursRow;
  glow?: "profit" | "loss" | "flat";
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <li>
      <Link className="yours-row" href={cardPath(row.card)}>
        <GlowSlab url={row.imageUrl} name={row.name} state={glow} className="yours-thumb" />
        <span className="yours-text">
          <span className="yours-name" title={row.name}>
            {row.name}
          </span>
          {children}
        </span>
        <span className="yours-side">
          <span className="yours-value">{formatUsdc(row.value)}</span>
          {aside}
        </span>
      </Link>
    </li>
  );
}

function PositionAside({ row }: { row: PerpRow | BetRow }) {
  const pnl = pnlText(row.pnl);
  return (
    <>
      <span className={`yours-pnl pnl-${pnl.state}`}>
        <span className="pnl-word">{pnl.word}</span> {pnl.amount}
      </span>
      <Sparkline values={row.spark ?? []} state={pnl.state} />
    </>
  );
}

function DeadlineChip({ row, now }: { row: PerpRow | BetRow; now: bigint }) {
  if (row.deadline === undefined) return null;
  return <span className="b-chip">{formatCountdown(row.deadline - now)}</span>;
}

function Perp({ row, now }: { row: PerpRow; now: bigint }) {
  return (
    <Frame row={row} glow={positionState(row.pnl)} aside={<PositionAside row={row} />}>
      <span className="yours-line">
        <span className="coin small" aria-hidden="true">
          {MARKETS[row.market].glyph}
        </span>
        <Direction side={row.side} />
        <strong>{positionWord(row.side, row.leverage)}</strong>
        <span className="muted">{row.market}</span>
      </span>
      <span className="muted">Owed {formatUsdc(row.owed)}</span>
      <DeadlineChip row={row} now={now} />
    </Frame>
  );
}

function Bet({ row, now }: { row: BetRow; now: bigint }) {
  return (
    <Frame row={row} glow={positionState(row.pnl)} aside={<PositionAside row={row} />}>
      <span className="yours-line">
        <span className="coin small" aria-hidden="true">
          &#10003;
        </span>
        <strong>{row.outcome === "yes" ? "Yes" : "No"}</strong>
      </span>
      <span className="yours-question">{row.question}</span>
      <span className="muted">Owed {formatUsdc(row.owed)}</span>
      <DeadlineChip row={row} now={now} />
    </Frame>
  );
}

function Owned({ row, nowDate }: { row: OwnedRow; nowDate: Date }) {
  const left = windowLeft(row.windowEndsAt, nowDate);
  return (
    <Frame row={row}>
      {row.grade ? <span className="muted">{row.grade}</span> : null}
      <span className="kept-chip">{row.status ?? "Kept"}</span>
      {left ? <span className="muted">Buyback Window {left}</span> : null}
    </Frame>
  );
}

/** The rows of Your Cards in their sections: On a perp, On a prediction market, Owned; a section without rows is not drawn. */
export function YoursList({ rows, now, nowDate }: { rows: YoursRow[]; now: bigint; nowDate: Date }) {
  const { sections } = buildSections(rows);
  return (
    <>
      {sections.map((section) => (
        <section key={section.key} className="yours-section" aria-labelledby={`sec-${section.key}`}>
          <h2 id={`sec-${section.key}`} className="yours-heading">
            {section.title}
            <span className="yours-count">{section.rows.length}</span>
          </h2>
          <ul className="yours-rows">
            {section.rows.map((row) =>
              row.kind === "perp" ? (
                <Perp key={row.card} row={row} now={now} />
              ) : row.kind === "bet" ? (
                <Bet key={row.card} row={row} now={now} />
              ) : (
                <Owned key={row.card} row={row} nowDate={nowDate} />
              ),
            )}
          </ul>
        </section>
      ))}
    </>
  );
}
