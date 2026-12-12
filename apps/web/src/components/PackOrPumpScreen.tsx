"use client";

import { isAddress } from "@solana/kit";
import { type FormEvent, type MouseEvent, type ReactNode, useState } from "react";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import {
  BAND_ROWS,
  BAND_WORDS,
  type Band,
  BOTH_ARE_BETS,
  type BoardView,
  biggestBand,
  type ChipCoin,
  COIN_WORDS,
  type Coin,
  type CoinRangeView,
  coinFigures,
  coinNote,
  coinResult,
  dayOf,
  dollarsBack,
  type Example,
  FLOOR_USD,
  HOLD_HOURS,
  type PackSide,
  pickerPacks,
  sharePct,
  VANISHED_BELOW_USD,
} from "@/lib/packOrPump";
import { accentFor, type Pack } from "@/lib/packs";
import { packOrPumpPath, packPath } from "@/lib/routes";
import { Button } from "./Button";
import { IntentLink } from "./IntentLink";
import { PackArt } from "./PackArt";
import { PinnedBar } from "./PinnedBar";
import { type RipOffer, RipRefusal } from "./RipRefusal";
import { SiteHeader } from "./SiteHeader";
import { SkLine } from "./Skeletons";

export type PackOrPumpRip = {
  label: string;
  disabled: boolean;
  hint?: ReactNode;
  onRip: (pack: Pack) => void;
};

/** One coin against the pack: the chosen mint (from `?coin=`), the trending chips and the coin's range. */
export type CoinChoice = {
  coin: string | undefined;
  /** Undefined while read: the coins trending on Solana that can be measured, each with its range. */
  trending: ChipCoin[] | undefined;
  /** Undefined while read, or with no coin chosen. */
  range: CoinRangeView | undefined;
  /** Moves the comparison to a pack and a coin (none: this week's launches) without loading the screen again. */
  onCompare: (code: string, coin: string | undefined) => void;
};

/**
 * A link to another comparison: a plain click moves in place, while a click that opens a new tab, or a copied link,
 * still gets the real address.
 */
function CompareLink({
  code,
  coin,
  choice,
  className,
  current,
  children,
}: {
  code: string;
  coin: string | undefined;
  choice: CoinChoice;
  className: string;
  current: boolean;
  children: ReactNode;
}) {
  const stay = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    choice.onCompare(code, coin);
  };
  return (
    <a
      href={packOrPumpPath(code, coin)}
      className={className}
      aria-current={current ? "page" : undefined}
      onClick={stay}
    >
      {children}
    </a>
  );
}

export function PackOrPumpScreen({
  code,
  pack,
  packs,
  view,
  rip,
  error,
  offer,
  howOpen,
  choice,
}: {
  code: string;
  pack: Pack | undefined;
  packs: readonly Pack[] | undefined;
  view: BoardView | undefined;
  rip: PackOrPumpRip;
  error?: string;
  offer?: RipOffer;
  /** Fixture screens open How this is measured. */
  howOpen?: boolean;
  choice: CoinChoice;
}) {
  return (
    <div className="page pack-page pop-page">
      <SiteHeader />
      <div className="pack-page-bar pop-head">
        <IntentLink href={packPath(code)} className="back-arrow" aria-label="Back to the pack">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        </IntentLink>
        <h1 className="pop-title">Pack or Pump</h1>
      </div>
      <main className="pop-main">
        {pack && packs ? (
          <Picker packs={pickerPacks(packs, pack)} current={pack} choice={choice} />
        ) : (
          <div className="pop-picker">
            <SkLine width="100%" />
          </div>
        )}
        <CoinPicker code={code} choice={choice} />
        <CoinTable code={code} pack={pack} view={view} choice={choice} rip={rip} />
        {choice.coin ? (
          <RangeLedger pack={pack} view={view} range={choice.range} />
        ) : (
          <Ledger pack={pack} view={view} howOpen={howOpen} />
        )}
        <PinnedBar className="rip-bar">
          <RipRefusal error={error} offer={offer} />
          {rip.hint}
          <Button
            variant="primary"
            className="rip"
            sweep
            disabled={rip.disabled || !pack}
            onClick={() => pack && rip.onRip(pack)}
          >
            {rip.label}
          </Button>
        </PinnedBar>
      </main>
    </div>
  );
}

function Picker({ packs, current, choice }: { packs: Pack[]; current: Pack; choice: CoinChoice }) {
  return (
    <nav className="pop-picker" aria-label="Compare another pack">
      {packs.map((p) => (
        <CompareLink
          key={p.code}
          code={p.code}
          coin={choice.coin}
          choice={choice}
          className="pop-pick"
          current={p.code === current.code}
        >
          <span className="pop-pick-art">
            <PackArt pack={p} accent={accentFor(p.price)} />
          </span>
          <span className="pop-pick-price">${p.price}</span>
        </CompareLink>
      ))}
    </nav>
  );
}

const shortAddress = (mint: string) => `${mint.slice(0, 4)}…${mint.slice(-4)}`;

function CoinMark({ coin }: { coin: Coin }) {
  return coin.image ? (
    // biome-ignore lint/performance/noImgElement: a coin's picture on CoinGecko's own image host, 22 px
    <img className="pop-chip-icon" src={coin.image} alt="" width={22} height={22} />
  ) : (
    <span className="pop-chip-icon pop-chip-mark" aria-hidden="true">
      {coin.symbol.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** The chips (this week's launches, then the coins trending on Solana) and the address field. */
function CoinPicker({ code, choice }: { code: string; choice: CoinChoice }) {
  const { coin, trending, range } = choice;
  const chosen = range && "coin" in range ? range.coin : undefined;
  const listed = trending?.some((c) => c.mint === coin) ?? false;
  const [typed, setTyped] = useState("");
  const [refused, setRefused] = useState<string>();

  const choose = (text: string) => {
    const mint = text.trim();
    if (!isAddress(mint)) return setRefused(COIN_WORDS.notAddress);
    setRefused(undefined);
    setTyped("");
    choice.onCompare(code, mint);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    choose(typed);
  };

  return (
    <div className="pop-coin-picker">
      <nav className="pop-chips" aria-label="Compare with">
        <CompareLink code={code} coin={undefined} choice={choice} className="pop-chip" current={!coin}>
          This week's launches
        </CompareLink>
        {coin && !listed ? (
          <CompareLink code={code} coin={coin} choice={choice} className="pop-chip" current>
            {chosen ? <CoinMark coin={chosen} /> : null}
            {chosen ? `$${chosen.symbol}` : shortAddress(coin)}
          </CompareLink>
        ) : null}
        {trending === undefined ? (
          <span className="pop-chip pop-chip-wait" aria-hidden="true">
            <SkLine width="4em" />
          </span>
        ) : (
          trending.map((c) => (
            <CompareLink
              key={c.mint}
              code={code}
              coin={c.mint}
              choice={choice}
              className="pop-chip"
              current={c.mint === coin}
            >
              <CoinMark coin={c} />${c.symbol}
            </CompareLink>
          ))
        )}
      </nav>
      <form className="pop-address" onSubmit={submit}>
        <input
          className="pop-address-input"
          type="text"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData("text");
            if (isAddress(pasted.trim())) {
              e.preventDefault();
              choose(pasted);
            }
          }}
          placeholder="Paste a coin's address"
          aria-label="A coin's address"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-invalid={refused ? true : undefined}
          aria-describedby={refused ? "pop-address-refused" : undefined}
        />
      </form>
      {refused ? (
        <p className="pop-address-refused" id="pop-address-refused" role="alert">
          {refused}
        </p>
      ) : null}
    </div>
  );
}

type Ratios = { worst?: number; typical?: number; best?: number };

/** Where a dollar figure sits on a row's strip: the bars' log scale, so every row reads against the others. */
const stripAt = (dollars: number | undefined, top: number) =>
  dollars === undefined ? undefined : `${(barShare(dollars, top) * 100).toFixed(2)}%`;

/** One row's range: a line from its worst to its best, a dot at its typical, the price paid marked, one scale. */
function Strip({
  ratios,
  price,
  top,
  of,
}: {
  ratios: Ratios;
  price: number;
  top: number;
  of: "pack" | "coins";
}) {
  const at = (ratio: number | undefined) => stripAt(ratio === undefined ? undefined : ratio * price, top);
  const from = at(ratios.worst);
  const to = at(ratios.best);
  const dot = at(ratios.typical);
  return (
    <span className={`pop-strip ${of}`} aria-hidden="true">
      <span className="pop-strip-paid" style={{ left: stripAt(price, top) }} />
      {from && to ? (
        <span className="pop-strip-span" style={{ left: from, width: `calc(${to} - ${from})` }} />
      ) : null}
      {dot ? <span className="pop-strip-dot" style={{ left: dot }} /> : null}
    </span>
  );
}

const FIGURES = ["worst", "typical", "best"] as const;

/**
 * A laptop's view: the pack and every coin offered, each with what its price came back as at worst, typically and at
 * best, on one scale. A coin's row is the link that compares it further, under the table.
 */
function CoinTable({
  code,
  pack,
  view,
  choice,
  rip,
}: {
  code: string;
  pack: Pack | undefined;
  view: BoardView | undefined;
  choice: CoinChoice;
  rip: PackOrPumpRip;
}) {
  const price = pack?.price ?? 25;
  const side: PackSide | undefined = pack && view ? view.packs[pack.code] : undefined;
  const { coin, range, trending } = choice;
  const pasted: ChipCoin[] =
    coin && range?.state === "measured" && !trending?.some((c) => c.mint === coin)
      ? [{ ...range.coin, range }]
      : [];
  const coins = [...pasted, ...(trending ?? [])];
  const packRatios: Ratios = { worst: side?.worst, typical: side?.typical, best: side?.best };
  const top = Math.max(price, ...[side?.best ?? 0, ...coins.map((c) => c.range.best)].map((r) => r * price));

  return (
    <section className="pop-table" aria-label={`$${price} in this pack and in each coin`}>
      <table>
        <thead>
          <tr>
            <th scope="col">
              <span className="visually-hidden">${price} in</span>
            </th>
            <th scope="col">Worst</th>
            <th scope="col">Typical</th>
            <th scope="col">Best</th>
            <th scope="col">
              <span className="visually-hidden">From worst to best</span>
            </th>
            <td />
          </tr>
        </thead>
        <tbody>
          <tr className="pop-table-pack">
            <th scope="row">
              {pack ? (
                <span className="pop-table-name">
                  <span className="pop-table-art" aria-hidden="true">
                    <PackArt pack={pack} accent={accentFor(pack.price)} />
                  </span>
                  ${price} {pack.name}
                </span>
              ) : (
                <SkLine width="10em" />
              )}
            </th>
            {FIGURES.map((key) => {
              const ratio = packRatios[key];
              return (
                <td key={key} className="pop-table-fig of-pack">
                  {ratio !== undefined ? dollarsBack(ratio, price) : view ? "–" : <SkLine width="3em" />}
                </td>
              );
            })}
            <td className="pop-table-strip">
              <Strip ratios={packRatios} price={price} top={top} of="pack" />
            </td>
            <td className="pop-table-act">
              <Button
                variant="primary"
                className="rip"
                sweep
                disabled={rip.disabled || !pack}
                onClick={() => pack && rip.onRip(pack)}
              >
                {rip.label}
              </Button>
            </td>
          </tr>
          {trending === undefined
            ? [1, 2, 3].map((n) => (
                <tr key={n} className="pop-table-wait">
                  <th scope="row">
                    <SkLine width="6em" />
                  </th>
                  {FIGURES.map((key) => (
                    <td key={key} className="pop-table-fig">
                      <SkLine width="3em" />
                    </td>
                  ))}
                  <td className="pop-table-strip" />
                  <td />
                </tr>
              ))
            : coins.map((c) => (
                <tr key={c.mint} className={c.mint === coin ? "is-chosen" : undefined}>
                  <th scope="row">
                    <CompareLink
                      code={code}
                      coin={c.mint}
                      choice={choice}
                      className="pop-table-coin"
                      current={c.mint === coin}
                    >
                      <CoinMark coin={c} />${c.symbol}
                    </CompareLink>
                  </th>
                  {FIGURES.map((key) => (
                    <td key={key} className="pop-table-fig of-coin">
                      {dollarsBack(c.range[key], price)}
                    </td>
                  ))}
                  <td className="pop-table-strip">
                    <Strip ratios={c.range} price={price} top={top} of="coins" />
                  </td>
                  <td />
                </tr>
              ))}
        </tbody>
      </table>
    </section>
  );
}

/** Bars on one scale for every figure on screen: a log scale, so one big pull or pump does not flatten the rest. */
const barShare = (dollars: number, top: number) =>
  top <= 0 ? 0 : Math.max(0, Math.log1p(dollars) / Math.log1p(top));

const RANGE_ROWS = [
  { key: "worst", words: "Worst" },
  { key: "typical", words: "Typical" },
  { key: "best", words: "Best" },
] as const;

/** The pack's worst, typical and best pull against one coin's worst, typical and best three days. */
function RangeLedger({
  pack,
  view,
  range,
}: {
  pack: Pack | undefined;
  view: BoardView | undefined;
  range: CoinRangeView | undefined;
}) {
  const price = pack?.price ?? 25;
  const side: PackSide | undefined = pack && view ? view.packs[pack.code] : undefined;
  const packRatios = { worst: side?.worst, typical: side?.typical, best: side?.best };
  const coinRatios =
    range?.state === "measured"
      ? { worst: range.worst, typical: range.typical, best: range.best }
      : undefined;
  const figures = range ? coinFigures(range, price) : undefined;
  const top = Math.max(
    ...[...Object.values(packRatios), ...Object.values(coinRatios ?? {})].map((r) => (r ?? 0) * price),
  );
  const symbol = range && "coin" in range ? `$${range.coin.symbol}` : "this coin";

  return (
    <>
      <section className="pop-ledger pop-range" aria-label={`$${price} in this pack and in ${symbol}`}>
        <div className="pop-ledger-head">
          <h2>{pack ? `$${price} ${pack.name}` : <SkLine width="8em" />}</h2>
          <h2>{range ? `$${price} in ${symbol}` : <SkLine width="6em" />}</h2>
        </div>
        <div className="pop-range-grid">
          {RANGE_ROWS.map(({ key, words }) => {
            const packRatio = packRatios[key];
            const coinRatio = coinRatios?.[key];
            return (
              <div key={key} className={`pop-range-row ${key}`}>
                <span className="pop-range-fig of-pack">
                  {packRatio !== undefined ? (
                    dollarsBack(packRatio, price)
                  ) : view ? (
                    "–"
                  ) : (
                    <SkLine width="3em" />
                  )}
                </span>
                <span className="pop-track pack">
                  {packRatio !== undefined ? (
                    <span
                      className="pop-fill"
                      style={{ width: `${barShare(packRatio * price, top) * 100}%` }}
                    />
                  ) : null}
                </span>
                <span className="pop-band">{words}</span>
                <span className="pop-track coins">
                  {coinRatio !== undefined ? (
                    <span
                      className="pop-fill coins"
                      style={{ width: `${barShare(coinRatio * price, top) * 100}%` }}
                    />
                  ) : null}
                </span>
                <span className="pop-range-fig of-coin">
                  {figures ? figures[key] : range ? "–" : <SkLine width="3em" />}
                </span>
              </div>
            );
          })}
        </div>
        <div className="pop-range-notes">
          <p className="pop-range-note">
            Pack: every pull at its {pack ? `${pack.buybackPct}% ` : ""}instant buyback
            {view?.packsReadAtSec ? `, read ${dayOf(view.packsReadAtSec)}` : ""}.
          </p>
          <p className="pop-range-note" role="status">
            {range ? coinNote(range, price) : "Reading this coin's last 30 days of prices on CoinGecko…"}
          </p>
          <p className="pop-range-note pop-floor">{BOTH_ARE_BETS}</p>
        </div>
      </section>
      <p className="pop-credit">
        <a href={ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
          <span>Data powered by</span>
          {/* biome-ignore lint/performance/noImgElement: CoinGecko's own SVG lockup, shown at its size and never optimised */}
          <img src="/coingecko-api.svg" alt="CoinGecko API" width={110} height={20} />
        </a>
      </p>
    </>
  );
}

function Ledger({
  pack,
  view,
  howOpen,
}: {
  pack: Pack | undefined;
  view: BoardView | undefined;
  howOpen?: boolean;
}) {
  const loaded = view && view.state !== "unavailable" ? view : undefined;
  const side: PackSide | undefined = pack && view ? view.packs[pack.code] : undefined;
  const [chosen, setChosen] = useState<Band>();
  const band = chosen ?? (loaded ? biggestBand(loaded.coin.bands) : "lostOverHalf");
  const price = pack?.price ?? 25;
  const waiting = view === undefined;

  return (
    <>
      {view?.state === "stale" && (
        <p className="pop-note" role="status">
          The coin numbers are from {dayOf(view.computedAtSec)}. Kasor has not been able to read CoinGecko
          since, so they have not moved.
        </p>
      )}
      <div className="pop-tiles">
        <section className="pop-tile" aria-label="This pack">
          <h2 className="pop-tile-label">Typically back</h2>
          <p className="pop-tile-value">
            {side ? dollarsBack(side.typical, price) : waiting ? <SkLine width="3em" /> : "–"}
          </p>
          <p className="pop-tile-sub">
            {side
              ? `Worst pull ${dollarsBack(side.worst, price)} · average ${dollarsBack(side.average, price)}`
              : " "}
          </p>
        </section>
        <section className="pop-tile coins" aria-label="New coins">
          <h2 className="pop-tile-label">Typically back</h2>
          <p className="pop-tile-value">
            {loaded ? dollarsBack(loaded.coin.typical, price) : waiting ? <SkLine width="3em" /> : "–"}
          </p>
          <p className="pop-tile-sub">{loaded ? `Worst ${dollarsBack(loaded.coin.worst, price)}` : " "}</p>
        </section>
      </div>

      <section className="pop-ledger" aria-label={`$${price} in this pack and in new coins`}>
        <div className="pop-ledger-head">
          <h2>{pack ? `$${price} ${pack.name}` : <SkLine width="8em" />}</h2>
          <h2>${price} in new coins</h2>
        </div>
        {BAND_ROWS.map((b) => (
          <button
            key={b}
            type="button"
            className="pop-row"
            aria-pressed={b === band}
            disabled={!loaded}
            onClick={() => setChosen(b)}
          >
            <span className="pop-pct">{side ? sharePct(side.bands[b]) : ""}</span>
            <span className="pop-track pack">
              {side && side.bands[b] > 0 ? (
                <span className="pop-fill" style={{ width: `${side.bands[b] * 100}%` }} />
              ) : null}
            </span>
            <span className="pop-band">{BAND_WORDS[b]}</span>
            <span className="pop-track coins">
              {loaded && loaded.coin.bands[b] > 0 ? (
                <span className="pop-fill coins" style={{ width: `${loaded.coin.bands[b] * 100}%` }} />
              ) : null}
            </span>
            <span className="pop-pct">{loaded ? sharePct(loaded.coin.bands[b]) : ""}</span>
          </button>
        ))}
        {loaded ? (
          <Examples band={band} examples={loaded.coin.examples[band]} />
        ) : view?.state === "unavailable" ? (
          <p className="pop-empty">
            No coin numbers to show right now. The pack side is Kasor's own reading.
          </p>
        ) : null}
      </section>

      <details className="pop-how" open={howOpen}>
        <summary>How this is measured</summary>
        <HowMeasured view={loaded} side={side} pack={pack} />
      </details>

      <p className="pop-credit">
        {loaded ? (
          <span>
            {loaded.coin.coins.toLocaleString("en-US")} coins launched {dayOf(loaded.coin.fromSec)} to{" "}
            {dayOf(loaded.coin.toSec)}
            {loaded.source === "recorder" ? ", from Kasor's recording of new pools" : ""}
          </span>
        ) : null}
        <a href={ATTRIBUTION.url} target="_blank" rel="noopener noreferrer">
          <span>Data powered by</span>
          {/* biome-ignore lint/performance/noImgElement: CoinGecko's own SVG lockup, shown at its size and never optimised */}
          <img src="/coingecko-api.svg" alt="CoinGecko API" width={110} height={20} />
        </a>
      </p>
    </>
  );
}

function Examples({ band, examples }: { band: Band; examples: Example[] }) {
  if (examples.length === 0) return <p className="pop-empty">No coin landed here this week.</p>;
  return (
    <ul className="pop-coins" aria-label={`${BAND_WORDS[band]}: coins from this week`}>
      <li className="pop-coins-note">
        {BAND_WORDS[band]}: real coins, each bought when its launch hour closed and held {HOLD_HOURS} hours
      </li>
      {examples.map((e) => (
        <li key={e.pool} className="pop-coin">
          <strong className="pop-coin-symbol">${e.symbol}</strong>
          <Spark path={e.path} />
          <span className={e.ratio >= 1 ? "pop-coin-result up" : "pop-coin-result"}>{coinResult(e)}</span>
        </li>
      ))}
    </ul>
  );
}

function Spark({ path }: { path: number[] }) {
  const W = 96;
  const H = 32;
  const top = Math.max(1, ...path);
  const points = path
    .map(
      (v, i) =>
        `${((i / Math.max(1, path.length - 1)) * W).toFixed(1)},${(H - (v / top) * (H - 2) - 1).toFixed(1)}`,
    )
    .join(" ");
  const entry = (H - (1 / top) * (H - 2) - 1).toFixed(1);
  return (
    <svg className="pop-spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
      <line x1="0" x2={W} y1={entry} y2={entry} className="pop-spark-entry" />
      <polyline className="pop-spark-line" points={points} fill="none" />
    </svg>
  );
}

const usd = (n: number) => `$${n.toLocaleString("en-US")}`;

function HowMeasured({
  view,
  side,
  pack,
}: {
  view: Exclude<BoardView, { state: "unavailable" }> | undefined;
  side: PackSide | undefined;
  pack: Pack | undefined;
}) {
  const price = pack?.price ?? 25;
  return (
    <div className="pop-how-body">
      <p className="pop-how-p">
        Both are bets. A pack has a floor: every pull is a Card you can sell back at once
        {side ? `, and this pack's worst pull still pays ${dollarsBack(side.worst, price)}` : ""}. A new coin
        has none.
      </p>
      <p className="pop-how-p">
        <strong className="pop-how-lead">New coins.</strong> Every Solana coin that traded at least{" "}
        {usd(FLOOR_USD)} in the hour it launched: ${price} in at the close of that hour, out {HOLD_HOURS}{" "}
        hours later, at CoinGecko's prices. A coin whose token has under {usd(VANISHED_BELOW_USD)} of
        liquidity left is counted as gone, $0.
        {view?.source === "recorder"
          ? ` The coins come from Kasor's own recording of CoinGecko's newest pools, read at a random minute every ${view.plan === "demo" ? "four hours" : "hour"}: an even slice of each day's launches.`
          : " Until Kasor's own recording holds enough coins, they are the newest launches of each hour from CoinGecko's on-chain data, so they were bought sooner after launch than most."}
      </p>
      <p className="pop-how-p">
        <strong className="pop-how-lead">Typically back</strong> is the middle result: half did better, half
        worse. One coin can swing an average by thousands of percent, so none is shown for coins. "About even
        or up" runs from 10% down to just under double.
      </p>
      {view ? (
        <p className="pop-how-p">
          Coins from a launchpad: typically {dollarsBack(view.coin.origins.launchpad.typical, price)} back (
          {view.coin.origins.launchpad.coins}). Pools opened straight on an exchange:{" "}
          {dollarsBack(view.coin.origins.dex.typical, price)} ({view.coin.origins.dex.coins}).{" "}
          {view.coin.stopped > 0
            ? `${sharePct(view.coin.stopped)} of coins were about even only because nobody traded them in their last day.`
            : ""}
        </p>
      ) : null}
      <p className="pop-how-p">
        <strong className="pop-how-lead">This pack.</strong> Kasor's own reading of every Card the pack holds,
        weighted by its stated odds, at its
        {pack ? ` ${pack.buybackPct}%` : ""} instant buyback.
      </p>
    </div>
  );
}
