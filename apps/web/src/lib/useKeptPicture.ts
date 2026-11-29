"use client";

import { useSyncExternalStore } from "react";
import { keptPicture, subscribePictures } from "./cardPicture";

const noPicture = () => undefined;

/**
 * The picture address this browser keeps for a Card (see `cardPicture`), following it as it changes. The browser's memory is
 * not the server's: on the server and while the page hydrates there is none, so the first render matches the server's.
 */
export function useKeptPicture(card: string): string | undefined {
  return useSyncExternalStore(subscribePictures, () => keptPicture(card), noPicture);
}
