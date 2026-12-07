import type { QueryClient } from "@tanstack/react-query";
import type { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import { marketHistoryRead, marketRead } from "./data/markets";
import { packPagesRead, splitPricesRead } from "./data/packPages";
import { fillingSplitsRead } from "./data/splits";
import { isWorldAddress } from "./pm/outside";
import { CARDS, cardPath, marketPath, packPath } from "./routes";

/** What the browser says of its connection (`navigator.connection`); browsers that do not say are taken as fast. */
export type Connection = { saveData?: boolean; effectiveType?: string };

/**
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
export type Screens = { prefetch(href: string, options?: { kind: PrefetchKind }): void } | null;
const FULL = { kind: "full" as PrefetchKind };

/** A screen with no data of its own to preload. */
export function preloadScreen(screens: Screens, href: string) {
  screens?.prefetch(href, FULL);
}

/** A pack's screen, the first page of its Cards and its Pack Split prices and filling splits. */
export function preloadPack(client: QueryClient, screens: Screens, code: string) {
  screens?.prefetch(packPath(code), FULL);
  void client.prefetchInfiniteQuery(packPagesRead(code, "cards"));
  void client.prefetchQuery(splitPricesRead(code));
  void client.prefetchQuery(fillingSplitsRead(code));
}

/** A market's screen, the market and its history. A World preview market has neither read of its own. */
export function preloadMarket(client: QueryClient, screens: Screens, address: string) {
  screens?.prefetch(marketPath(address), FULL);
  if (isWorldAddress(address)) return;
  void client.prefetchQuery(marketRead(address));
  void client.prefetchQuery(marketHistoryRead(address));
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
  screens?.prefetch(cardPath(card), FULL);
  void cardReads().then(({ buybackRead, cardInfoRead, cardLoanRead }) => {
    void client.prefetchQuery(cardInfoRead(card, viewer));
    void client.prefetchQuery(buybackRead(card));
    if (fingerDown) void client.prefetchQuery(cardLoanRead(card));
  });
}

/** How recent a background read of Your Cards may be before the home screen asks again. */
export const YOURS_IN_BACKGROUND_MS = 30_000;

/** Your Cards' screen and the wallet's Cards, Loans, prices and pictures, read while the Player is elsewhere. */
export function preloadYourCards(client: QueryClient, screens: Screens, owner: string) {
  screens?.prefetch(CARDS, FULL);
  void cardReads().then(({ yoursRead }) =>
    client.prefetchQuery({ ...yoursRead(owner), staleTime: YOURS_IN_BACKGROUND_MS }),
  );
}
