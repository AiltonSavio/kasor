"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { MintStore } from "@/components/tokens/MintStore";
import { Connected, studioDesign } from "../../creator-fixtures";
import { answerFetch } from "../../fixtureFetch";
import { SHELF_SESSION, SHELF_WORLDS, type ShelfWorld, shelfAnswer } from "./shelf-answers";

/** Bonk's page with Ben's wallet connected: short of one Pack, or holding a payment the shelf shows above its Packs. */
export const SHELF_FIXTURES = [
  "token-shelf-gallery-short",
  "token-shelf-compare-short",
  "token-shelf-gallery-check",
  "token-shelf-default-check",
  "token-shelf-compare-not-opened",
  "token-shelf-default-refunded",
] as const;
type ShelfName = (typeof SHELF_FIXTURES)[number];
const WORLDS: Record<ShelfName, ShelfWorld> = SHELF_WORLDS;

export const isShelfFixture = (name: string): name is ShelfName =>
  (SHELF_FIXTURES as readonly string[]).includes(name);

/** How far the page's clock moves at a time while it outwaits the shelf: more than the shelf's whole wait. */
const STEP_MS = 5 * 60_000;

/**
 * Moves `Date.now` on by `STEP_MS` every half second until Check Pack shows: the shelf's wait for the paid Pack then
 * gives up as it would after its minutes. Returns the undo.
 */
function outwaitShelf() {
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real.call(Date) + ahead;
  const timer = setInterval(() => {
    if (document.querySelector(".shelf-recovery button")) clearInterval(timer);
    else ahead += STEP_MS;
  }, 500);
  return () => {
    clearInterval(timer);
    Date.now = real;
  };
}

export function ShelfFixture({ name }: { name: ShelfName }) {
  const world = WORLDS[name];
  const router = useRouter();
  const inAddress = useSearchParams().get("session") === SHELF_SESSION;
  // The checkout rides in the address, as on a token's page. The page drops it from there once it lets the checkout
  // go (a refund), and the screen stays drawn.
  const [held, setHeld] = useState(inAddress);
  if (inAddress && !held) setHeld(true);
  const shown = !world.session || held;
  useEffect(() => {
    if (!shown) router.replace(`/dev/screens/${name}?session=${SHELF_SESSION}`);
  }, [shown, name, router]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const stop = answerFetch((url, body) => shelfAnswer(world, url, body, Date.now()));
    const undo = world.outwaits ? outwaitShelf() : undefined;
    setReady(true);
    return () => {
      undo?.();
      stop();
    };
  }, [world]);
  return ready && shown ? (
    <Connected listed={false} usdc={world.usdc}>
      <MintStore mint={studioDesign.draft.mint} />
    </Connected>
  ) : null;
}
