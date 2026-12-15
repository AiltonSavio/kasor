import { createContext, useContext, useSyncExternalStore } from "react";
import { NETWORK } from "../config";

export const PagesKnown = createContext<boolean | undefined>(undefined);
export const localKey = (address: string) => `kasor:${NETWORK}:creator:${address}`;
const changed = "creator-pages";
function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(changed, notify);
    window.removeEventListener("storage", notify);
  };
}
export function rememberPages(address: string, hasPages: boolean) {
  try {
    localStorage.setItem(`${localKey(address)}:saved`, hasPages ? "1" : "0");
    window.dispatchEvent(new Event(changed));
  } catch {}
}
export function useHasPages(address?: string) {
  const known = useContext(PagesKnown);
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!address) return false;
      if (known !== undefined) return known;
      try {
        return (
          localStorage.getItem(`${localKey(address)}:saved`) === "1" ||
          JSON.parse(localStorage.getItem(localKey(address)) ?? "[]").length > 0
        );
      } catch {
        return false;
      }
    },
    () => false,
  );
}
