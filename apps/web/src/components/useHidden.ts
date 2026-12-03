"use client";

import { useSyncExternalStore } from "react";
import { type Hidden, hiddenOn } from "@/lib/hidden";

const NONE: Hidden[] = [];
let read: Hidden[] | undefined;
const onPage = () => {
  read ??= hiddenOn(document.documentElement);
  return read.length > 0 ? read : NONE;
};
const never = () => () => undefined;

/** The choices this visitor's country hides. The server's HTML holds them all; CSS keeps them unseen until this reads. */
export function useHidden(): Hidden[] {
  return useSyncExternalStore(never, onPage, () => NONE);
}
