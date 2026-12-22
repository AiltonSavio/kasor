"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { logoAccentRead } from "@/lib/data/tokenPacks";
import { formatCents } from "@/lib/money";
import { accentFor, type Pack } from "@/lib/packs";
import { pouchArtUrl } from "@/lib/pouchFace";
import { mintPath, tokensPath } from "@/lib/routes";
import { tokenSeal } from "@/lib/tokenMedallion";
import { cardPack } from "@/lib/tokenPack/cardPack";
import {
  CLAIMED_COLUMNS,
  type ClaimedSort,
  type ClaimedToken,
  claimedFigures,
  claimedOrder,
  tokensPage,
} from "@/lib/tokenPack/claimed";
import { pagePacks } from "@/lib/tokenPack/community";
import { IntentLink } from "../IntentLink";
import { LitLight } from "../LitLight";
import { PackArt } from "../PackArt";
import { Segmented, type SegmentedOption } from "../Segmented";
import { Skeleton, SkLine } from "../Skeletons";
import "./home-tiles.css";
import "./tokens-list.css";

const ORDERS: SegmentedOption<ClaimedSort>[] = [
  { value: "hot", label: "Hot 7d" },
  { value: "new", label: "New" },
  { value: "volume", label: "Volume" },
];
/** How many tokens the home shows under its search; the Tokens page holds them all. */
const HOME_COUNT = 6;

type Ranked = ClaimedToken & { rank: number };

/** A token's round logo, or its first letter when it has none or fails to load. */
export function TokenMark({ token }: { token: { image?: string; symbol: string } }) {
  const [failed, setFailed] = useState<string>();
  return token.image && failed !== token.image ? (
    // biome-ignore lint/performance/noImgElement: a token's picture comes from CoinGecko's hosts or our bounded route, not ours.
    <img
      className="tk-claimed-mark"
      src={token.image}
      alt=""
      width={48}
      height={48}
      loading="lazy"
      onError={() => setFailed(token.image)}
    />
  ) : (
    <span className="tk-claimed-mark tk-claimed-letter" aria-hidden="true">
      {token.symbol.slice(0, 1)}
    </span>
  );
}

/** A token's place, logo and name; in the table (`row`) its market follows, on a phone alone, where those columns go. */
function Names({ token, row }: { token: Ranked; row?: boolean }) {
  const [price, cap] = claimedFigures(token);
  return (
    <span className="tk-claimed-names">
      <span className="tk-claimed-rank">{row ? token.rank : `#${token.rank}`}</span>
      <TokenMark token={token} />
      <span className="tk-claimed-name">
        <strong>{token.name}</strong>
        {row || token.symbol !== token.name ? (
          <span className="tk-claimed-symbol">
            {token.symbol}
            {row && token.priceUsd !== undefined ? (
              <span className="tk-claimed-market"> · {price?.value}</span>
            ) : null}
          </span>
        ) : null}
        {token.fromMetadata && token.name !== shortAddress(token.mint) ? (
          <span className="tk-claimed-symbol">{shortAddress(token.mint)}</span>
        ) : null}
        {row && token.marketCapUsd !== undefined ? (
          <span className="tk-claimed-symbol tk-claimed-market">Market cap {cap?.value}</span>
        ) : null}
      </span>
      <svg
        className="tk-claimed-go"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        <path d="m9 5 7 7-7 7" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      </svg>
    </span>
  );
}

/** What the Tokens page lists: every token in an order, or only the ones the connected wallet holds. */
export type TokensOrder = ClaimedSort | "mine";
const MINE: SegmentedOption<TokensOrder> = { value: "mine", label: "Mine" };

/** The list's title and its order control; with `onMine`, the control's fourth segment is the wallet's own tokens. */
export function TokensHead({
  order,
  onSort,
  onMine,
  as: Title,
}: {
  order: TokensOrder;
  onSort: (sort: ClaimedSort) => void;
  onMine?: () => void;
  as: "h1" | "h2";
}) {
  return (
    <div className="tk-claimed-head">
      <Title id="tk-claimed-title">Tokens</Title>
      <Segmented<TokensOrder>
        label="Order"
        value={order}
        options={onMine ? [...ORDERS, MINE] : ORDERS}
        onChange={(next) => (next === "mine" ? onMine?.() : onSort(next))}
      />
    </div>
  );
}

/** What a home tile says of a token's Packs: its volume in that order, else its week; nothing while it has neither. */
function packsLine(token: ClaimedToken, sort: ClaimedSort): string | undefined {
  if (sort === "volume" && token.volume !== "0") return `${formatCents(BigInt(token.volume))} in Packs`;
  if (token.recentPacks > 0)
    return `${token.recentPacks} ${token.recentPacks === 1 ? "Pack" : "Packs"} in 7d`;
}

/** A token on the home: its own Pack, sealed with its logo, on a panel the Pack lights. */
function HomeTile({ token, packs, sort }: { token: ClaimedToken; packs?: Pack[]; sort: ClaimedSort }) {
  const { data: logo } = useQuery(logoAccentRead(token.image));
  // Waits for the logo's colour (2.5 seconds at most), so the tile never swaps one Pack for another.
  const pack = packs && logo && cardPack(pagePacks(packs, { packs: token.offers ?? [] }), logo);
  const [price, cap] = claimedFigures(token);
  const line = packsLine(token, sort);
  return (
    <IntentLink className="lit tk-home-tile" href={mintPath(token.mint)}>
      <LitLight art={pack && pouchArtUrl(pack.price, pack.category.label)} />
      <span className="tk-home-pack" aria-hidden="true">
        {pack ? (
          <PackArt pack={pack} accent={accentFor(pack.price)} {...tokenSeal(token)} sizes="112px" />
        ) : (
          <Skeleton className="sk-pouch" />
        )}
      </span>
      <strong>{token.name}</strong>
      <span className="tk-home-symbol">{token.symbol}</span>
      <span className="tk-home-market">
        {token.priceUsd === undefined ? null : <b>{price?.value}</b>}
        {token.marketCapUsd === undefined ? null : <span>{cap?.value} cap</span>}
      </span>
      {line ? <span className="tk-home-packs">{line}</span> : null}
    </IntentLink>
  );
}

/** The first tokens in an order, under the home's search: one lit tile each, leading to the Tokens page for the rest. */
export function TokenTiles({
  tokens,
  packs,
  sort,
  onSort,
}: {
  /** CoinGecko's lockup above them, beside the search, credits their prices. */
  tokens: ClaimedToken[] | undefined;
  packs?: Pack[];
  sort: ClaimedSort;
  onSort: (sort: ClaimedSort) => void;
}) {
  if (!tokens?.length) return null;
  return (
    <section className="tk-claimed" aria-labelledby="tk-claimed-title" data-layout="tiles">
      <TokensHead order={sort} onSort={onSort} as="h2" />
      <ul className="tk-home-tiles">
        {claimedOrder(tokens, sort)
          .slice(0, HOME_COUNT)
          .map((token) => (
            <li key={token.mint}>
              <HomeTile token={token} packs={packs} sort={sort} />
            </li>
          ))}
      </ul>
      <IntentLink className="tk-claimed-all" href={tokensPath(sort, 1)}>
        See all tokens
      </IntentLink>
    </section>
  );
}

function Pager({ sort, page, pages }: { sort: ClaimedSort; page: number; pages: number }) {
  if (pages < 2) return null;
  const step = (to: number, label: string) =>
    to < 1 || to > pages ? (
      <span className="tk-claimed-step" aria-disabled="true">
        {label}
      </span>
    ) : (
      <IntentLink className="tk-claimed-step" href={tokensPath(sort, to)}>
        {label}
      </IntentLink>
    );
  return (
    <nav className="tk-claimed-pager" aria-label="Pages">
      {step(page - 1, "Previous")}
      <span aria-current="page">
        Page {page} of {pages}
      </span>
      {step(page + 1, "Next")}
    </nav>
  );
}

/** Every token in an order, twelve a page: the Tokens page. */
export function TokensTable({
  tokens,
  sort,
  page: asked,
  onSort,
  onMine,
}: {
  tokens: ClaimedToken[];
  sort: ClaimedSort;
  page: number;
  onSort: (sort: ClaimedSort) => void;
  /** Chooses the connected wallet's own tokens: the order control's fourth segment. */
  onMine?: () => void;
}) {
  const { page, pages, tokens: shown } = tokensPage(claimedOrder(tokens, sort), asked);
  return (
    <section className="tk-claimed" aria-labelledby="tk-claimed-title" data-layout="table">
      <TokensHead order={sort} onSort={onSort} onMine={onMine} as="h1" />
      <table className="tk-claimed-table" data-sort={sort}>
        <thead>
          <tr>
            <th scope="col">Token</th>
            {CLAIMED_COLUMNS.map((label) => (
              <th key={label} scope="col" data-label={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((token) => (
            <tr key={token.mint}>
              <th scope="row">
                <IntentLink className="tk-claimed-row-link" href={mintPath(token.mint)}>
                  <Names token={token} row />
                </IntentLink>
              </th>
              {claimedFigures(token).map(({ label, value, kasor }) => (
                <td key={label} data-label={label} data-kasor={kasor}>
                  {value}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <Pager sort={sort} page={page} pages={pages} />
    </section>
  );
}

const SKELETON_ROWS = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

/** The Tokens table while the list is read: its header, and a row of a logo, a name and figures for each token to come. */
export function TokensTableSkeleton({
  order,
  onSort,
  onMine,
}: {
  order: ClaimedSort;
  onSort: (sort: ClaimedSort) => void;
  onMine?: () => void;
}) {
  return (
    <section className="tk-claimed" aria-labelledby="tk-claimed-title" aria-busy="true" data-layout="table">
      <TokensHead order={order} onSort={onSort} onMine={onMine} as="h1" />
      <span className="visually-hidden" role="status">
        Reading the tokens
      </span>
      <table className="tk-claimed-table" data-sort={order} aria-hidden="true">
        <thead>
          <tr>
            <th scope="col">Token</th>
            {CLAIMED_COLUMNS.map((label) => (
              <th key={label} scope="col" data-label={label}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {SKELETON_ROWS.map((row) => (
            <tr key={row}>
              <th scope="row">
                <span className="tk-claimed-names">
                  <span className="tk-claimed-rank" />
                  <Skeleton className="tk-claimed-mark sk-round" />
                  <span className="tk-claimed-name">
                    <SkLine width="8em" />
                    <SkLine width="3.5em" />
                  </span>
                </span>
              </th>
              {CLAIMED_COLUMNS.map((label) => (
                <td key={label} data-label={label}>
                  <SkLine width="3.8em" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
