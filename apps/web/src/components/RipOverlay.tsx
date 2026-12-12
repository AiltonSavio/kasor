"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { accentFor } from "@/lib/packs";
import { ripDetails } from "@/lib/ripDetails";
import { ripMark } from "@/lib/ripTiming";
import { cardPath } from "@/lib/routes";
import { tickerLine } from "@/lib/ticker";
import { useMarketPrices } from "@/lib/useMarketPrices";
import type { Active } from "./RipProvider";
import type { RipCard } from "./rip3d/Rip3D";

const Rip3D = lazy(() => import("./rip3d/Rip3D").then((m) => ({ default: m.Rip3D })));

/** How long the rip waits on the Card's screen before it sends the Player there itself. */
export const LANDING_WAIT_MS = 10_000;

const slabOnScreen = (): HTMLImageElement | undefined => {
  const img = document.querySelector<HTMLImageElement>(".card-page-slab .slab");
  return img?.complete && img.naturalWidth > 0 ? img : undefined;
};

export function RipOverlay({
  active,
  reduced,
  onHandOver,
  onDone,
}: {
  active: Active;
  reduced: boolean;
  onHandOver: () => void;
  onDone: () => void;
}) {
  const quotes = useMarketPrices();
  const line = tickerLine(quotes);
  const [onScreen, setOnScreen] = useState(false);
  const [cardHref, setCardHref] = useState<string>();
  useEffect(() => {
    if (!active.reveal || onScreen) return;
    const t = setInterval(() => {
      if (!slabOnScreen()) return;
      ripMark("slab-shown");
      setOnScreen(true);
    }, 80);
    return () => clearInterval(t);
  }, [active.reveal, onScreen]);
  const deliveredCard = active.reveal?.card.address;
  const stayOnPage = active.stayOnPage === true;
  useEffect(() => {
    if (!deliveredCard) return;
    const href = cardPath(deliveredCard);
    const t = setTimeout(() => {
      if (stayOnPage || window.location.pathname === href) setOnScreen(true);
      else setCardHref(href);
    }, LANDING_WAIT_MS);
    return () => clearTimeout(t);
  }, [deliveredCard, stayOnPage]);
  useEffect(() => {
    if (cardHref) window.location.assign(cardHref);
  }, [cardHref]);
  const factsSettled = active.facts !== undefined;
  const card: RipCard | undefined =
    active.reveal && onScreen && factsSettled
      ? {
          name: active.reveal.card.name,
          imageUrl: active.reveal.card.imageUrl,
          details: ripDetails(active.facts ?? [], active.reveal.card.rarity),
        }
      : undefined;
  return (
    <Suspense fallback={null}>
      <Rip3D
        pouchArt={active.pouchArt}
        price={active.pack.price}
        name={active.pack.name}
        category={active.pack.category.label}
        accent={accentFor(active.pack.price)}
        card={card}
        expectImage={active.reveal?.card.imageUrl ?? active.image}
        stage={active.stage}
        walletName={active.walletName}
        from={active.from?.rect}
        reducedMotion={reduced}
        cardHref={cardHref}
        getSlabRect={() => slabOnScreen()?.getBoundingClientRect()}
        getTickerText={() => line}
        onHandOver={onHandOver}
        onDone={onDone}
      />
    </Suspense>
  );
}
