import { formatCents, formatOwedCents } from "@/lib/money";
import { cents, positionState } from "@/lib/position";
import { type ShelfTokens, shelfKey, shelfName } from "@/lib/yoursShelves";
import type { CollectionTotals } from "@/lib/yoursTotals";
import { Num } from "./Num";
import { Tile } from "./Tile";
import { TokenMark } from "./TokenMark";

type Props = {
  totals: CollectionTotals;
  tokens: ShelfTokens;
  /** A bet is still being read: Positions shows a dash, not a figure that will change. */
  positionsReading?: boolean;
};

export const cardsWord = (n: number) => `${n} ${n === 1 ? "Card" : "Cards"}`;

/** The collection's value and one line per token; You owe and Positions only for a wallet with a Loan or a position. */
export function YoursTotals({ totals, tokens, positionsReading = false }: Props) {
  const { positions } = totals;
  const state = positions === undefined ? "flat" : positionState(positions);
  const tiles = totals.owed !== undefined || positions !== undefined;
  return (
    <div className="yours-totals">
      <p className="yours-worth">
        <Num value={formatCents(totals.value)} /> <span className="yours-worth-unit">USDC</span>
      </p>
      {totals.byToken.length > 0 && (
        <ul className="yours-tokens" aria-label="By token">
          {totals.byToken.map((g) => (
            <li key={shelfKey(g.token)} className="yours-token">
              <TokenMark token={g.token} tokens={tokens} />
              <span className="yours-token-name">{shelfName(g.token, tokens)}</span>
              <span className="yours-token-count">{cardsWord(g.cards)}</span>
              <span className="yours-token-value">
                <Num value={formatCents(g.value)} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {tiles && (
        <div className="stat-row totals3">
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
      )}
    </div>
  );
}
