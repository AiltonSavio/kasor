"use client";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { hexToRgb } from "@/lib/carousel";
import { NETWORK } from "@/lib/config";
import { useGames } from "@/lib/data/games";
import { noteVisit } from "@/lib/data/rooms";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { explorerAddressUrl } from "@/lib/explorer";
import { gamesLine, type ModePolicy, usdcAmount } from "@/lib/games/availability";
import { gamesBackPath, trackGamesReturn } from "@/lib/games/focus";
import { accentFor, formatPrice, type Pack } from "@/lib/packs";
import { pouchArtUrl } from "@/lib/pouchFace";
import { LEADERBOARD } from "@/lib/routes";
import { tokenSeal } from "@/lib/tokenMedallion";
import { pagePacks } from "@/lib/tokenPack/community";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { ExplorerIconLink } from "../ExplorerLink";
import { InPlace } from "../InPlace";
import { LitLight } from "../LitLight";
import { PackArt } from "../PackArt";
import { SiteHeader } from "../SiteHeader";
import { useWallet } from "../WalletContext";
import { BattleArt, battleSlabs, RoomArt, SplitArt } from "./GameArt";
import { MintLogo } from "./MintHeader";
import { OpenGames } from "./OpenGames";
import "./games.css";

/** A room's panel is lit by both of its Packs, each in its own colour. */
function pairLight({ low, high }: { low: Pack; high: Pack }) {
  const light = (pack: Pack) => hexToRgb(accentFor(pack.price)).join(" ");
  return { "--pair-low": light(low), "--pair-high": light(high) } as React.CSSProperties;
}

type Props = { mint: string; fixture?: { policy: ModePolicy; stale: boolean; ages?: false } };
export function Games(props: Props) {
  return NETWORK === "devnet" ? <GamesScreen {...props} /> : null;
}
function GamesScreen({ mint, fixture }: Props) {
  useEffect(() => trackGamesReturn(mint), [mint]);
  useEffect(() => {
    if (!fixture) noteVisit(mint);
  }, [mint, fixture]);
  const code = useSearchParams().get("pack") ?? "";
  const [choosing, setChoosing] = useState(false);
  const { wallet } = useWallet();
  const identity = useQuery(mintIdentityRead(mint));
  const { design, games, catalog, pulls, prices } = useGames(mint, code, fixture);
  const packs = catalog.packs ?? [];
  const options = design.data ? pagePacks(packs, design.data.draft) : packs;
  const selected = packs.find((p) => p.code === code);
  const seal = tokenSeal(identity.data, design.data?.draft);
  const symbol = identity.data?.symbol ?? "this token";
  const refresh = games.find((game) => game.action === "Refresh Packs");
  const failed = [identity, design, prices, pulls].filter((read) => read.isError);
  const problem =
    failed.length === 0
      ? refresh?.reason
      : failed.length === 1 && !refresh && (design.isError || prices.isError)
        ? "Pack Split could not be checked."
        : "Some details could not be loaded.";
  function retry() {
    for (const read of failed) void read.refetch();
    if (refresh) catalog.retry();
  }
  const slabs = pulls.data?.pages[0]?.items;
  const back = gamesBackPath(mint, code);
  return (
    <div className="page">
      <SiteHeader />
      <main className="games">
        <Button variant="quiet" size="compact" href={back}>
          ‹ Back to Packs
        </Button>
        <div className="games-heading">
          <h1>Games</h1>
          <Button href={LEADERBOARD} variant="quiet" size="compact">
            Leaderboard
          </Button>
        </div>
        <p className="games-mint">
          Playing for
          <MintLogo key={identity.data?.image} image={identity.data?.image} size={20} />
          <bdi>{symbol}</bdi>
          <span>· {shortAddress(mint)}</span>
          <ExplorerIconLink
            name={`View ${symbol}'s mint on the explorer`}
            title={mint}
            // Token identities come from mainnet even when Games runs on devnet.
            href={explorerAddressUrl(mint, "mainnet")}
          />
        </p>
        {wallet && <OpenGames wallet={wallet.address} />}
        <section className="games-selection">
          {selected && (
            <div className="games-art">
              <PackArt
                pack={selected}
                accent={accentFor(selected.price)}
                {...seal}
                sizes="(min-width: 900px) 46px, 32px"
              />
            </div>
          )}
          <h2>
            {selected ? `${selected.name}\u00a0·\u00a0${formatPrice(selected.price)}` : "Choose a Pack"}
          </h2>
          {options.length > 0 && (
            <Button size="compact" aria-haspopup="dialog" onClick={() => setChoosing(true)}>
              Change Pack
            </Button>
          )}
        </section>
        {problem ? (
          <div className="games-problem">
            <InPlace because="screen">{problem}</InPlace>
            <Button size="compact" variant="quiet" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : (
          <div role="status">
            {!catalog.packs ? (
              "Loading Packs…"
            ) : !selected ? (
              games[0]?.reason
            ) : (
              <span className="visually-hidden">{gamesLine(games)}</span>
            )}
          </div>
        )}
        <Dialog open={choosing} title="Choose a Pack" onClose={() => setChoosing(false)}>
          <div className="price-filter-list">
            {options.map((p) => (
              <Button
                key={p.code}
                className="price-filter-row"
                selected={p.code === code}
                onClick={() => {
                  if (code !== p.code) {
                    const url = new URL(window.location.href);
                    url.searchParams.set("pack", p.code);
                    window.history.pushState(null, "", url);
                  }
                  setChoosing(false);
                }}
              >
                <span>{p.name}</span>
                <span>{formatPrice(p.price)}</span>
              </Button>
            ))}
          </div>
        </Dialog>
        {(catalog.packs || catalog.failed) && (
          <div className="games-list">
            {games.map((game) => (
              <article
                key={game.kind}
                className="split-card lit"
                data-state={game.state}
                data-game={game.kind}
                style={game.kind === "room" && game.pair ? pairLight(game.pair) : undefined}
                aria-label={game.name}
              >
                <LitLight
                  art={
                    game.kind === "split"
                      ? selected && pouchArtUrl(selected.price, selected.category.label)
                      : game.kind === "battle"
                        ? battleSlabs(slabs)[0]
                        : undefined
                  }
                />
                <div className="split-card-text">
                  <h2>{game.name}</h2>
                  <p>{game.seats}</p>
                  {game.entry !== undefined && (
                    <strong>
                      {game.entryFrom ? "Entry from" : "Entry"} {usdcAmount(game.entry)}
                    </strong>
                  )}
                  <p>{game.rules}</p>
                  {game.downside && game.state === "available" && <p>{game.downside}</p>}
                  {game.state === "available" && game.href ? (
                    <Button size="compact" variant="primary" sweep href={game.href}>
                      {game.action}
                    </Button>
                  ) : (
                    <span className="games-state" title={game.reason}>
                      {game.action === "Try again" || (refresh && catalog.stale)
                        ? "Could not be checked"
                        : game.label}
                    </span>
                  )}
                </div>
                <div className="split-card-art" aria-hidden="true">
                  {game.kind === "room" && game.pair && <RoomArt key={code} {...game.pair} seal={seal} />}
                  {game.kind === "split" && selected && <SplitArt pack={selected} seal={seal} />}
                  {game.kind === "battle" && selected && (
                    <BattleArt key={selected.code} items={slabs} loading={pulls.isPending} />
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
