import type { QueryClient } from "@tanstack/react-query";
import type { useRouter } from "next/navigation";
import { SHOWN_FOR } from "./data/client";
import { CARDS, cardPath } from "./routes";

/** What the browser says of its connection (`navigator.connection`); browsers that do not say are taken as fast. */
export type Connection = { saveData?: boolean; effectiveType?: string };

/**
 * Preloading the next screen. This file holds the rule and the Card's preloads; a pack's and a market's live beside their
 * reads (`data/packPages.ts`, `data/markets.ts`), so a screen loads only the reads it preloads.
 *
 * The rule for preloading the next screen. A finger going down on a pack, a market or a Card (or a pointer over it,
 * or focus) always preloads it: the tap follows within a moment. Being in view preloads it, and a known wallet's Cards
 * are read in the background on the home screen, only when the Player does not save data (Save-Data) and the
 * connection is not slow (an effective type of 3G or slower).
 */
export function preloadsInView(connection: Connection | undefined): boolean {
  if (!connection) return true;
  return !connection.saveData && !["slow-2g", "2g", "3g"].includes(connection.effectiveType ?? "");
}

export const thisConnection = (): Connection | undefined =>
  typeof navigator === "undefined" ? undefined : (navigator as { connection?: Connection }).connection;

/** A Card's reads load the chain's code: only a screen that preloads one loads it, not the home screen with its packs. */
const cardReads = () => import("./data/cards");

/** The router's prefetch, or none where no router is mounted. A full prefetch brings the screen itself, not its shell. */
export type Screens = Pick<ReturnType<typeof useRouter>, "prefetch"> | null;
type PrefetchOptions = NonNullable<Parameters<NonNullable<Screens>["prefetch"]>[1]>;
const FULL = { kind: "full" } as PrefetchOptions;

/** A screen itself, not its shell; its data is the caller's to preload. */
export function preloadScreen(screens: Screens, href: string) {
  screens?.prefetch(href, FULL);
}

/**
 * A Card's screen, its record and its Buyback Price. Its Loan is read afresh on arrival, so it is asked only when the
 * finger goes down (`fingerDown`): the screen then joins the read already on its way instead of starting its own.
 */
export function preloadCard(
  client: QueryClient,
  screens: Screens,
  card: string,
  viewer: string | undefined,
  { fingerDown = false } = {},
) {
  preloadScreen(screens, cardPath(card));
  void cardReads().then(({ buybackRead, cardInfoRead, cardLoanRead }) => {
    void client.prefetchQuery(cardInfoRead(card, viewer));
    void client.prefetchQuery(buybackRead(card));
    if (fingerDown) void client.prefetchQuery(cardLoanRead(card));
  });
}

/** Your Cards' screen and the wallet's Cards, Loans, prices and pictures, read while the Player is elsewhere. */
export function preloadYourCards(client: QueryClient, screens: Screens, owner: string) {
  preloadScreen(screens, CARDS);
  void cardReads().then(({ yoursRead }) =>
    client.prefetchQuery({ ...yoursRead(owner), staleTime: SHOWN_FOR.yoursInBackground }),
  );
}
