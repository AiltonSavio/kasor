"use client";

import { useEffect, useState } from "react";
import { MintStore } from "@/components/tokens/MintStore";
import { Connected, studioDesign } from "../../creator-fixtures";
import { answerFetch } from "../../fixtureFetch";
import { SHELF_WORLDS, type ShelfWorld, shelfAnswer } from "./shelf-answers";

/** Bonk's page with Ben's wallet connected, short of one Pack. */
export const SHELF_FIXTURES = ["token-shelf-gallery-short", "token-shelf-compare-short"] as const;
type ShelfName = (typeof SHELF_FIXTURES)[number];
const WORLDS: Record<ShelfName, ShelfWorld> = SHELF_WORLDS;

export const isShelfFixture = (name: string): name is ShelfName =>
  (SHELF_FIXTURES as readonly string[]).includes(name);

export function ShelfFixture({ name }: { name: ShelfName }) {
  const world = WORLDS[name];
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const stop = answerFetch((url, body) => shelfAnswer(world, url, body));
    setReady(true);
    return stop;
  }, [world]);
  return ready ? (
    <Connected listed={false} usdc={world.usdc}>
      <MintStore mint={studioDesign.draft.mint} />
    </Connected>
  ) : null;
}
