"use client";

import { type ReactNode, useState } from "react";
import { ATTRIBUTION } from "@/lib/coingeckoCredit";
import {
  BAND_ROWS,
  BAND_WORDS,
  type Band,
  type BoardView,
  biggestBand,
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

export function PackOrPumpScreen({
  code,
  pack,
  packs,
  view,
  rip,
  error,
  offer,
  howOpen,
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
          <Picker packs={pickerPacks(packs, pack)} current={pack} />
        ) : (
          <div className="pop-picker">
            <SkLine width="100%" />
          </div>
        )}
        <Ledger pack={pack} view={view} howOpen={howOpen} />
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

function Picker({ packs, current }: { packs: Pack[]; current: Pack }) {
  return (
    <nav className="pop-picker" aria-label="Compare another pack">
      {packs.map((p) => (
        <IntentLink
          key={p.code}
          href={packOrPumpPath(p.code)}
          replace
          className="pop-pick"
          aria-current={p.code === current.code ? "page" : undefined}
        >
          <span className="pop-pick-art">
            <PackArt pack={p} accent={accentFor(p.price)} />
          </span>
          <span className="pop-pick-price">${p.price}</span>
        </IntentLink>
      ))}
    </nav>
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
