import Link from "next/link";
import { windowLeft } from "@/lib/cardData";
import { formatCountdown } from "@/lib/live";
import { formatUsdc } from "@/lib/money";
import { pnlText, positionState, positionWord } from "@/lib/position";
import { cardPath } from "@/lib/routes";
import { type BetRow, buildSections, type OwnedRow, type PerpRow, type YoursRow } from "@/lib/yoursSections";
import { GlowSlab } from "./GlowSlab";
import { MarketLogo } from "./MarketLogo";
import { Pill } from "./Pill";

function Frame({
  row,
  glow,
  sub,
  tag,
  result,
}: {
  row: YoursRow;
  glow?: "profit" | "loss" | "flat";
  sub?: React.ReactNode;
  tag: React.ReactNode;
  result: React.ReactNode;
}) {
  return (
    <li>
      <Link className="yours-row" href={cardPath(row.card)}>
        <GlowSlab url={row.imageUrl} name={row.name} state={glow} className="yours-thumb" hero />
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

function Perp({ row, now }: { row: PerpRow; now: bigint }) {
  return (
    <Frame
      row={row}
      glow={positionState(row.pnl)}
      sub={
        <>
          <MarketLogo market={row.market} size={20} /> {row.market} · Owed {formatUsdc(row.owed)}
          {row.deadline !== undefined ? ` · ${formatCountdown(row.deadline - now)}` : ""}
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
          {row.question} · Owed {formatUsdc(row.owed)}
          {row.deadline !== undefined ? ` · ${formatCountdown(row.deadline - now)}` : ""}
        </>
      }
      tag={
        <Pill tone={row.outcome === "yes" ? "profit" : "loss"}>{row.outcome === "yes" ? "Yes" : "No"}</Pill>
      }
      result={
        row.pnl === undefined ? (
          <span className="yours-pnl tone-flat">
            <span className="visually-hidden">Reading the marks of the bet </span>…
          </span>
        ) : (
          <PnlText pnl={row.pnl} />
        )
      }
    />
  );
}

function Owned({ row, nowDate }: { row: OwnedRow; nowDate: Date }) {
  const left = windowLeft(row.windowEndsAt, nowDate);
  return (
    <Frame
      row={row}
      sub={[row.grade, left ? `Buyback Window ${left}` : undefined].filter(Boolean).join(" · ") || undefined}
      tag={<Pill>{row.status ?? "Kept"}</Pill>}
      result={<span className="yours-pnl tone-flat">{formatUsdc(row.value)}</span>}
    />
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
          <ul className="yours-card stagger">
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
