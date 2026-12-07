"use client";

import { useQuery } from "@tanstack/react-query";
import { jupiterEventsRead } from "@/lib/data/markets";
import { subjectArt } from "@/lib/pm/outside";
import { walletChoices } from "@/lib/predict/markets";
import { Button } from "./Button";
import { MarketCardFace } from "./MarketCard";
import { MarketCardSkeleton } from "./MarketListSkeleton";
import { NoMarkets } from "./NoMarkets";
import { useSecondTick } from "./useSecondTick";

const LIST = { home: "home-markets-list", board: "pb-hero", ticket: "pb-list-one" };

/** Each link opens the event at the venue, where the Player uses their own wallet. */
export function JupiterMarkets({ layout }: { layout: keyof typeof LIST }) {
  const feed = useQuery(jupiterEventsRead());
  useSecondTick(true);
  const now = Math.floor(Date.now() / 1000);
  const choices = feed.data && walletChoices(feed.data.events, BigInt(now));
  if (!choices && feed.isError)
    return (
      <div role="alert">
        We could not load the markets.{" "}
        <Button size="small" onClick={() => void feed.refetch()}>
          Try again
        </Button>
      </div>
    );
  if (choices?.length === 0) return <NoMarkets />;
  return (
    <>
      {layout === "ticket" && (
        <p className="muted">These markets open on Jupiter. Bet with USDC from your wallet.</p>
      )}
      <ul className={`pb-list ${LIST[layout]}`} aria-busy={!choices || undefined}>
        {choices
          ? choices.map((choice, index) => (
              <li key={choice.eventId} className={layout !== "home" && index === 0 ? "mk lead" : "mk"}>
                <a
                  className="mk-open"
                  href={`https://jup.ag/prediction/${encodeURIComponent(choice.eventId)}`}
                >
                  <MarketCardFace
                    title={choice.title}
                    category="other"
                    art={subjectArt(choice.kind === "crypto" ? "crypto" : "other")}
                    venue={<span className="mk-venue">Jupiter</span>}
                    end={Number(choice.closeTime)}
                    now={now}
                  />
                </a>
              </li>
            ))
          : [0, 1, 2].map((index) => (
              <li key={index}>
                <MarketCardSkeleton lead={layout !== "home" && index === 0} />
              </li>
            ))}
      </ul>
    </>
  );
}
