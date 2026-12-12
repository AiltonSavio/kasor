"use client";

import { useEffect, useState } from "react";
import type { CardInfo } from "@/lib/cardInfo";
import { accentFor, type Pack } from "@/lib/packs";
import { tierOf } from "@/lib/rarity";
import { type Fact, fetchRipFacts, ripDetails } from "@/lib/ripDetails";
import { markSplitRipSeen } from "@/lib/splitRipSeen";
import { tickerLine } from "@/lib/ticker";
import { useMarketPrices } from "@/lib/useMarketPrices";
import { Rip3D } from "./rip3d/Rip3D";

export function SplitRip({
  split,
  pack,
  card,
  info,
  onHandOver,
  onDone,
}: {
  split: string;
  pack: Pack;
  card: string;
  info: CardInfo | undefined;
  onHandOver: () => void;
  onDone: () => void;
}) {
  const [facts, setFacts] = useState<Fact[]>();
  const url = info?.imageUrl;
  const [pictureReady, setPictureReady] = useState<string>();
  useEffect(() => {
    if (!url) return;
    let live = true;
    const image = new Image();
    image.src = url;
    image.decode().then(
      () => live && setPictureReady(url),
      () => live && setPictureReady(url),
    );
    return () => {
      live = false;
    };
  }, [url]);
  const line = tickerLine(useMarketPrices());
  useEffect(() => {
    let live = true;
    void fetchRipFacts(card).then((f) => live && setFacts(f));
    return () => {
      live = false;
    };
  }, [card]);
  const rarity = facts?.find((f) => f.label === "Rarity")?.value;
  const ripCard =
    info && facts && (!url || pictureReady === url)
      ? {
          name: info.name,
          imageUrl: info.imageUrl,
          details: ripDetails(facts, rarity),
        }
      : undefined;
  return (
    <Rip3D
      price={pack.price}
      name={pack.name}
      category={pack.category.label}
      accent={accentFor(pack.price)}
      card={ripCard}
      landingReady={Boolean(info)}
      landingTier={tierOf(rarity)}
      expectImage={info?.imageUrl}
      getSlabRect={() => document.querySelector(".split-reveal-card")?.getBoundingClientRect()}
      getTickerText={() => line}
      onHandOver={() => {
        markSplitRipSeen(split);
        onHandOver();
      }}
      onDone={onDone}
    />
  );
}
