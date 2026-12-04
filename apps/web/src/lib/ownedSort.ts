import { OWNED_SORTS, type OwnedSort } from "./yoursSections";

const KEY = "kasor:owned-sort";

export function readOwnedSort(): OwnedSort {
  try {
    const saved = sessionStorage.getItem(KEY);
    return OWNED_SORTS.find((s) => s.key === saved)?.key ?? "newest";
  } catch {
    return "newest";
  }
}

export function saveOwnedSort(sort: OwnedSort): void {
  try {
    sessionStorage.setItem(KEY, sort);
  } catch {}
}
