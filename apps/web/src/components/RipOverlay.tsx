"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import { accentFor } from "@/lib/packs";
import { cardRarity } from "@/lib/rarity";
import { ripDetails } from "@/lib/ripDetails";
import { ripMark } from "@/lib/ripTiming";
import { cardCheckoutPath, cardPath } from "@/lib/routes";
import { useRibbonForScene } from "@/lib/useRibbonTape";
import type { Active } from "./RipProvider";
import type { RipCard } from "./rip3d/Rip3D";

const Rip3D = lazy(() => import("./rip3d/Rip3D").then((m) => ({ default: m.Rip3D })));

/** How long the rip waits on the Card's screen before it sends the Player there itself. */
export const LANDING_WAIT_MS = 10_000;

const landing = (card: string) => document.querySelector<HTMLElement>(`.card-page-slab[data-card="${card}"]`);

/** The Card's picture on its own screen, where a rip lands, once it is loaded. */
export const slabOnScreen = (card: string): HTMLImageElement | undefined => {
  const img = landing(card)?.querySelector<HTMLImageElement>(".slab");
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
  const getRibbon = useRibbonForScene(active.destination);
  const [target, setTarget] = useState<"waiting" | "screen" | "slab" | "static">("waiting");
  const [cardHref, setCardHref] = useState<string>();
  const deliveredCard = active.reveal?.card.address;
  const stayOnPage = active.stayOnPage === true;
  const image = active.reveal?.card.imageUrl;
  const session = active.session;
  useEffect(() => {
    if (!deliveredCard) return;
    const timer = setTimeout(() => {
      clearInterval(poll);
      if (stayOnPage || window.location.pathname === cardPath(deliveredCard)) setTarget("static");
      else setCardHref(session ? cardCheckoutPath(deliveredCard, session) : cardPath(deliveredCard));
    }, LANDING_WAIT_MS);
    const poll = setInterval(() => {
      if (!landing(deliveredCard)) return;
      if (slabOnScreen(deliveredCard)) {
        ripMark("slab-shown");
        setTarget("slab");
      } else if (!image) {
        setTarget("static");
      } else {
        setTarget("screen");
        return;
      }
      clearInterval(poll);
      clearTimeout(timer);
    }, 80);
    return () => {
      clearInterval(poll);
      clearTimeout(timer);
    };
  }, [deliveredCard, stayOnPage, image, session]);
  useEffect(() => {
    if (cardHref) window.location.assign(cardHref);
  }, [cardHref]);
  // The scene draws the Card from its own copy of the art: the screen's slab may still be loading under it.
  const animate = (target === "slab" || target === "screen") && active.facts !== undefined;
  const card: RipCard | undefined =
    active.reveal && (animate || target === "static")
      ? {
          name: active.reveal.card.name,
          imageUrl: animate ? image : undefined,
          details: ripDetails(active.facts ?? [], cardRarity(active.reveal.card, active.pack)),
        }
      : undefined;
  return (
    <Suspense fallback={null}>
      <Rip3D
        sealPath={active.sealPath}
        sealImage={active.sealImage}
        sealName={active.sealName}
        ribbon={active.ribbon}
        back={active.back}
        price={active.pack.price}
        category={active.pack.category.label}
        accent={accentFor(active.pack.price)}
        card={card}
        landingReady={target !== "waiting"}
        expectImage={active.reveal?.card.imageUrl ?? active.image}
        stage={active.stage}
        problem={active.reveal ? undefined : active.problem}
        walletName={active.walletName}
        from={active.from?.rect}
        reducedMotion={reduced}
        cardHref={cardHref}
        getSlabRect={() => (deliveredCard ? slabOnScreen(deliveredCard)?.getBoundingClientRect() : undefined)}
        getRibbon={getRibbon}
        onHandOver={onHandOver}
        onDone={onDone}
      />
    </Suspense>
  );
}
