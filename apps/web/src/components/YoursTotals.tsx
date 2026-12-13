import { formatCents, formatOwedCents } from "@/lib/money";
import { cents, positionState } from "@/lib/position";
import type { CollectionTotals } from "@/lib/yoursTotals";
import { Num } from "./Num";
import { Tile } from "./Tile";

type Props = {
  totals: CollectionTotals;
  /** What each token is called, by mint, where it has been read. */
  tokens: Readonly<Record<string, { symbol: string } | undefined>>;
  /** A bet is still being read: Positions shows a dash, not a figure that will change. */
  positionsReading?: boolean;
};

const plural = (n: number) => `${n} ${n === 1 ? "Card" : "Cards"}`;

/** The collection's value, and You owe and Positions only for a wallet with a Loan or a position. */
export function YoursTotals({ totals, tokens, positionsReading = false }: Props) {
  const { positions } = totals;
  const state = positions === undefined ? "flat" : positionState(positions);
  return (
    <>
      <div className="stat-row totals3">
        <Tile label="Cards value" value={<Num value={formatCents(totals.value)} />} />
        {totals.owed !== undefined && (
          <Tile label="You owe" value={<Num value={formatOwedCents(totals.owed)} />} />
        )}
        {positions !== undefined && (
          <Tile
            label="Positions"
            tone={state === "flat" ? undefined : state}
            value={
              positionsReading
                ? "—"
                : `${state === "profit" ? "+" : state === "loss" ? "−" : ""}${cents(positions < 0n ? -positions : positions)}`
            }
          />
        )}
      </div>
      {totals.byToken.length > 0 && (
        <ul className="yours-tokens">
          {totals.byToken.map((g) => {
            const symbol = g.token ? (tokens[g.token]?.symbol ?? "Token") : "USDC";
            return (
              <li key={g.token ?? "usdc"} className="yours-token">
                <span className="yours-token-name">{symbol}</span>
                <span className="yours-token-count">{plural(g.cards)}</span>
                <span className="yours-token-value">
                  <Num value={formatCents(g.value)} />
                  {g.about !== undefined && (
                    <span className="yours-token-about">
                      {" "}
                      about {Math.round(g.about).toLocaleString("en-US")} {symbol}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
