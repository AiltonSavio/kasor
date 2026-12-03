"use client";

import { useSyncExternalStore } from "react";
import { keptPicture, subscribePictures } from "./cardPicture";

const noPicture = () => undefined;

export function useKeptPicture(card: string): string | undefined {
  return useSyncExternalStore(subscribePictures, () => keptPicture(card), noPicture);
}
