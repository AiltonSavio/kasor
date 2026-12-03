"use client";

import { useEffect, useState } from "react";
import { accentFor, type Pack } from "@/lib/packs";
import { type Fact, fetchRipFacts, ripDetails } from "@/lib/ripDetails";
import { tickerLine } from "@/lib/ticker";
import { useMarketPrices } from "@/lib/useMarketPrices";
import type { CardInfo } from "@/lib/useYours";
import { Rip3D } from "./rip3d/Rip3D";

const SEEN = (split: string) => `kasor:split-ripped:${split}`;

export function splitRipSeen(split: string): boolean {
  try {
    return localStorage.getItem(SEEN(split)) !== null;
  } catch {
    return true;
  }
}

function markSeen(split: string) {
  try {
    localStorage.setItem(SEEN(split), "1");
  } catch {}
}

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
  const ripCard =
    info && facts && (!url || pictureReady === url)
      ? {
          name: info.name,
          imageUrl: info.imageUrl,
          details: ripDetails(facts, facts.find((f) => f.label === "Rarity")?.value),
        }
      : undefined;
  return (
    <Rip3D
      price={pack.price}
      name={pack.name}
      category={pack.category.label}
      accent={accentFor(pack.price)}
      card={ripCard}
      expectImage={info?.imageUrl}
      getSlabRect={() => document.querySelector(".split-reveal-card")?.getBoundingClientRect()}
      getTickerText={() => line}
      onHandOver={() => {
        markSeen(split);
        onHandOver();
      }}
      onDone={onDone}
    />
  );
}
