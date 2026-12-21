"use client";
import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@/lib/accountMenu";
import { NETWORK } from "@/lib/config";
import { boardRead } from "@/lib/data/board";
import { type Delta, reasons, type Week } from "@/lib/games/board";
import { formatUsdc } from "@/lib/money";
import { BOARD, TOKENS } from "@/lib/routes";
import { Button } from "../Button";
import { Num } from "../Num";
import { SiteHeader } from "../SiteHeader";
import { TokenMark } from "../TokenMark";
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
        <Button variant="quiet" size="compact" href={TOKENS}>
          ‹ Tokens
        </Button>
        <h1>Weekly board</h1>
        {fixture ? <WeekTable week={fixture} /> : <CurrentWeek />}
      </main>
    </div>
  );
}

function CurrentWeek() {
  const read = useQuery(boardRead());
  return (
    <>
      {read.isError && (
        <p role="alert">
          Could not refresh the board.{" "}
          <Button variant="quiet" onClick={() => void read.refetch()}>
            Try again
          </Button>
        </p>
      )}
      {read.data ? <WeekTable week={read.data} /> : read.isPending && <p role="status">Loading standings…</p>}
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
      <p className="board-time">
        Devnet · {date.format(start)} – {date.format(end)} 00:00 UTC
      </p>
      <strong>{left} left</strong>
      <div className="board-label">
        <span>Community</span>Insured value
      </div>
      {rows.length === 0 ? (
        <p>No games scored this week.</p>
      ) : (
        <ol>
          {rows.map(({ rank, mint, symbol, total }) => (
            <li key={mint}>
              <strong>
                <span className="visually-hidden">Rank </span>#{rank}
              </strong>
              <TokenMark token={mint} tokens={{ [mint]: { symbol, name: symbol } }} size={30} />
              <details>
                <summary>
                  <bdi>{symbol}</bdi>
                  <small>{shortAddress(mint)}</small>
                </summary>
                <code>{mint}</code>
              </details>
              <Num value={dollars(total)} />
            </li>
          ))}
        </ol>
      )}
      <p role="status">{pending} pending · Games count after all Cards and insured values are verified.</p>
      <p>
        Mystery Pack Rooms count.
        <br />
        Pack Split and Pack Battles are not counted yet.
      </p>
    </>
  );
}

export function BoardResult({ delta, now }: { delta: Delta; now: number }) {
  if (NETWORK !== "devnet") return null;
  return (
    <section className="board-result">
      <h2>Insured value · Devnet</h2>
      {delta.state === "scored" ? (
        delta.rows.map((row) => (
          <div className="board-score" key={row.mint}>
            <strong>
              <bdi>{row.symbol}</bdi> <Num value={`+${dollars(row.added)}`} />
            </strong>
            <span>
              #{row.rank} · {dollars(row.total)}{" "}
              {now >= delta.start && now < delta.end
                ? "this week"
                : `${date.format(delta.start)} – ${date.format(delta.end)} UTC`}
            </span>
          </div>
        ))
      ) : (
        <p role="status">
          <strong>{delta.state === "pending" ? "Pending" : "No score"}</strong> · {reasons[delta.reason]}
        </p>
      )}
      <Button href={BOARD} variant="quiet">
        Weekly standings ›
      </Button>
    </section>
  );
}
