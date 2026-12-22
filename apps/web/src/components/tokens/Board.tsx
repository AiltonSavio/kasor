"use client";
import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@/lib/accountMenu";
import { NETWORK } from "@/lib/config";
import { boardRead } from "@/lib/data/board";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { type Delta, reasons, type Week } from "@/lib/games/board";
import { formatUsdc } from "@/lib/money";
import { LEADERBOARD } from "@/lib/routes";
import { Button } from "../Button";
import { LogoLight } from "../LitLight";
import { Num } from "../Num";
import { SiteHeader } from "../SiteHeader";
import { ToastOf } from "../Toasts";
import { TokenMark } from "../TokenMark";
import { MintLogo } from "./MintHeader";
import "./board.css";

const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const dollars = (cents: number) => formatUsdc(BigInt(cents) * 10000n);
type Snapshot = Week & { now: number };

export function Standings({ fixture }: { fixture?: Snapshot }) {
  if (NETWORK !== "devnet") return null;
  return (
    <div className="page">
      <SiteHeader />
      <main className="weekly-board">
        {" "}
        <div className="board-heading">
          <h1>Leaderboard</h1>
          <span>Devnet</span>
        </div>
        {fixture ? <WeekTable week={fixture} /> : <CurrentWeek />}
      </main>
    </div>
  );
}

function CurrentWeek() {
  const read = useQuery(boardRead());
  return (
    <>
      <ToastOf
        words={read.isError && "Could not refresh the Leaderboard."}
        action={{ label: "Try again", run: () => void read.refetch() }}
      />
      {read.data ? <WeekTable week={read.data} /> : read.isPending && <p role="status">Loading…</p>}
    </>
  );
}

function WeekTable({ week }: { week: Snapshot }) {
  const { start, end, now, rows, pending } = week;
  const minutes = Math.ceil((end - now) / 60000);
  const left =
    minutes >= 1440
      ? `${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}h`
      : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return (
    <>
      <div className="board-week">
        <span>
          {date.format(start)} – {date.format(end)} · UTC
        </span>
        <strong>{left} left</strong>
      </div>
      <div className="board-table">
        {rows.length === 0 ? (
          <p>No games scored this week.</p>
        ) : (
          <>
            <div className="board-label">
              <span>Token</span>Insured value
            </div>
            <ol>
              {rows.map((row) => (
                <TokenRow key={row.mint} row={row} leader={rows[0].total} />
              ))}
            </ol>
          </>
        )}
      </div>
      {pending > 0 && (
        <div role="status" className="board-pending">
          <svg
            width="14"
            height="14"
            viewBox="0 0 14 14"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="6" />
            <path d="M7 3.5V7l3 1" />
          </svg>
          {pending} {pending === 1 ? "game" : "games"} pending
        </div>
      )}
    </>
  );
}

function TokenRow({ row, leader }: { row: Week["rows"][number]; leader: number }) {
  const { mint, rank, total } = row;
  const { data } = useQuery(mintIdentityRead(mint));
  const symbol = data?.symbol || row.symbol;
  const share = leader ? (100 * total) / leader : 0;
  return (
    <li className={rank === 1 ? "lit" : undefined}>
      {rank === 1 && <LogoLight image={data?.image} />}
      <strong className="board-rank" data-first={rank === 1}>
        <span className="visually-hidden">Rank </span>#{rank}
      </strong>
      {data?.image ? (
        <MintLogo key={data.image} image={data.image} size={48} />
      ) : (
        <TokenMark token={mint} tokens={{ [mint]: { symbol, name: symbol } }} size={34} />
      )}
      <details>
        <summary>
          <bdi>{symbol}</bdi>
          <small>{shortAddress(mint)}</small>
        </summary>
        <code>{mint}</code>
      </details>
      <Num value={dollars(total)} />
      <div aria-hidden="true" className="board-bar">
        <div style={{ width: `${share}%` }} />
      </div>
    </li>
  );
}

function ResultToken({ row, period }: { row: Delta["rows"][number]; period: string }) {
  const { data } = useQuery(mintIdentityRead(row.mint));
  const symbol = data?.symbol || row.symbol;
  return (
    <div className="board-score">
      {data?.image ? (
        <MintLogo key={data.image} image={data.image} size={24} />
      ) : (
        <TokenMark token={row.mint} tokens={{ [row.mint]: { symbol, name: symbol } }} size={24} />
      )}
      <div>
        <strong>
          <bdi>{symbol}</bdi> <Num value={`+${dollars(row.added)}`} />
        </strong>{" "}
        <span>
          · #{row.rank} · {dollars(row.total)} {period}
        </span>
      </div>
    </div>
  );
}

export function BoardResult({ delta, now }: { delta: Delta; now: number }) {
  if (NETWORK !== "devnet") return null;
  const period =
    now >= delta.start && now < delta.end
      ? "this week"
      : `${date.format(delta.start)} – ${date.format(delta.end)} UTC`;
  return (
    <section className="board-result">
      <div className="board-result-title">
        <h2>Insured value · Devnet</h2>
        <Button href={LEADERBOARD} variant="quiet">
          Leaderboard ›
        </Button>
      </div>
      {delta.state === "scored" ? (
        delta.rows.map((row) => <ResultToken key={row.mint} row={row} period={period} />)
      ) : (
        <p role="status">
          {delta.state === "pending" ? "Pending" : "No score"} · {reasons[delta.reason]}
        </p>
      )}
    </section>
  );
}
