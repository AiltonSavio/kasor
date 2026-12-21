"use client";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { NETWORK } from "@/lib/config";
import { usePublicPage } from "@/lib/data/community";
import { useGames } from "@/lib/data/games";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { explorerAddressUrl } from "@/lib/explorer";
import { gamesLine, type ModePolicy, testAmount } from "@/lib/games/availability";
import { trackGamesReturn } from "@/lib/games/focus";
import { accentFor, formatPrice } from "@/lib/packs";
import { mintPath } from "@/lib/routes";
import { tokenSeal } from "@/lib/tokenMedallion";
import { pagePacks } from "@/lib/tokenPack/community";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { PackArt } from "../PackArt";
import { Pill } from "../Pill";
import { SiteHeader } from "../SiteHeader";
import { Tile } from "../Tile";
import "./games.css";

type Props = { mint: string; fixture?: { policy: ModePolicy; stale: boolean } };
export function Games(props: Props) {
  return NETWORK === "devnet" ? <GamesScreen {...props} /> : null;
}
function GamesScreen({ mint, fixture }: Props) {
  useEffect(() => trackGamesReturn(mint), [mint]);
  const code = useSearchParams().get("pack") ?? "";
  const [choosing, setChoosing] = useState(false);
  const identity = useQuery(mintIdentityRead(mint));
  const design = usePublicPage(mint);
  const { games, catalog, retryPrices } = useGames(code, design.isError ? "failed" : design.data, fixture);
  const packs = catalog.packs ?? [];
  const options = design.data ? pagePacks(packs, design.data.draft) : packs;
  const selected = packs.find((p) => p.code === code);
  const back = mintPath(mint, code);
  return (
    <div className="page">
      <SiteHeader />
      <main className="games">
        <Button variant="quiet" size="compact" href={back}>
          ‹ Back to Packs
        </Button>
        <h1>Games</h1>
        {fixture && <p>Preview only · Example seats and prices</p>}
        <p>
          Playing for <strong>{identity.data?.symbol ?? "this token"}</strong>
        </p>
        <a
          className="games-mint"
          // Token identities come from mainnet even when Games runs on devnet.
          href={explorerAddressUrl(mint, "mainnet")}
          target="_blank"
          rel="noopener noreferrer"
        >
          {mint}
        </a>
        {identity.isError && <Button onClick={() => void identity.refetch()}>Retry token details</Button>}
        <section className="games-selection" style={{ borderColor: selected && accentFor(selected.price) }}>
          {selected && (
            <div className="games-art">
              <PackArt
                pack={selected}
                accent={accentFor(selected.price)}
                {...tokenSeal(identity.data, design.data?.draft)}
                sizes="88px"
              />
            </div>
          )}
          <div>
            <h2>{selected ? `${selected.name} · ${formatPrice(selected.price)}` : "Choose a Pack"}</h2>
            <p role="status">{!catalog.packs && !catalog.failed ? "Loading Packs…" : gamesLine(games)}</p>
            {options.length > 0 && (
              <Button size="compact" aria-haspopup="dialog" onClick={() => setChoosing(true)}>
                Change Pack
              </Button>
            )}
          </div>
        </section>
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
        <p>Explore without a wallet. Pay for a seat with your devnet wallet.</p>
        {(catalog.packs || catalog.failed) && (
          <div className="games-list">
            {games.map((game) => (
              <article key={game.name}>
                <div className="games-state">
                  <Pill tone={game.state === "available" ? "profit" : "neutral"}>{game.label}</Pill>
                  {game.seats}
                </div>
                <h2>{game.name}</h2>
                {game.entry !== undefined && (
                  <Tile label={game.entryFrom ? "Entry from" : "Entry"} value={testAmount(game.entry)} />
                )}
                <p>{game.rules}</p>
                <p>{game.downside}</p>
                <p className="games-reason">{game.reason}</p>
                {game.href ? (
                  <Button
                    {...(game.state === "available"
                      ? ({ variant: "primary", sweep: true } as const)
                      : ({ variant: "secondary" } as const))}
                    href={game.href}
                  >
                    {game.action}
                  </Button>
                ) : game.action === "Try again" ? (
                  <Button onClick={() => void (design.isError ? design.refetch() : retryPrices())}>
                    {game.action}
                  </Button>
                ) : game.action === "Refresh Packs" ? (
                  <Button onClick={catalog.retry}>{game.action}</Button>
                ) : game.action === "Change Pack" && options.length > 1 ? (
                  <Button aria-haspopup="dialog" onClick={() => setChoosing(true)}>
                    {game.action}
                  </Button>
                ) : (
                  <Button href={back}>Back to Packs</Button>
                )}
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
