import { formatCents, formatOwedCents } from "@/lib/money";
import { cents, positionState } from "@/lib/position";
import { type ShelfTokens, shelfId, shelfKey, shelfName } from "@/lib/yoursShelves";
import type { CollectionTotals } from "@/lib/yoursTotals";
import { Num } from "./Num";
import { TokenMark } from "./TokenMark";

type Props = {
  totals: CollectionTotals;
  tokens: ShelfTokens;
  /** The lists above the shelves, first in the panel. */
  lent?: readonly LentList[];
};

export const cardsWord = (n: number) => `${n} ${n === 1 ? "Card" : "Cards"}`;

/** A link to a list above the shelves (Cards with a trade or a Loan): its heading's id, its name and its Cards. */
export type LentList = { id: string; title: string; cards: number };

/**
 * The collection's worth, what is owed and what is open, and a link per token to its shelf: a panel beside the Cards on
 * a desktop, the page's first lines on a phone. A lone token is named once, by its shelf; You owe and Positions only for
 * a wallet with a Loan or a position.
 */
export function YoursTotals({ totals, tokens, lent = [] }: Props) {
  const { positions } = totals;
  const state = positions === undefined ? "flat" : positionState(positions);
  return (
    <div className="yours-totals">
      <p className="yours-worth">
        <Num value={formatCents(totals.value)} /> <span className="visually-hidden">USDC</span>
      </p>
      {(totals.owed !== undefined || positions !== undefined) && (
        <dl className="yours-sums">
          {totals.owed !== undefined && (
            <div>
              <dt>You owe</dt> <dd>{formatOwedCents(totals.owed)}</dd>
            </div>
          )}
          {positions !== undefined && (
            <div>
              <dt>Positions</dt>{" "}
              <dd className={state === "flat" ? undefined : `tone-${state}`}>
                {`${state === "profit" ? "+" : state === "loss" ? "−" : ""}${cents(positions < 0n ? -positions : positions)}`}
              </dd>
            </div>
          )}
        </dl>
      )}
      {totals.byToken.length + lent.length > 1 && (
        <nav className="yours-tokens" aria-label="By token">
          {lent.map((list) => (
            <a key={list.id} className="yours-token" href={`#${list.id}`}>
              <span className="yours-token-dot" aria-hidden="true" />
              <span className="yours-token-name">{list.title}</span>
              <span className="yours-token-value">{list.cards}</span>
              <span className="visually-hidden"> {list.cards === 1 ? "Card" : "Cards"}</span>
            </a>
          ))}
          {totals.byToken.map((g) => (
            <a key={shelfKey(g.token)} className="yours-token" href={`#${shelfId(g.token)}`}>
              <TokenMark token={g.token} tokens={tokens} size={30} />
              <span className="yours-token-name">{shelfName(g.token, tokens)}</span>
              <span className="visually-hidden"> {cardsWord(g.cards)} </span>
              <span className="yours-token-value">
                <Num value={formatCents(g.value)} />
              </span>
            </a>
          ))}
        </nav>
      )}
    </div>
  );
}
