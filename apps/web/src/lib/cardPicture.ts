import { isAllowedCardImage } from "./rip3d/cardImage";

const KEY = (card: string) => `kasor:picture:${card}`;

type PictureStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const thisVisit = new Map<string, string>();
const listeners = new Set<() => void>();

function browserStorage(): PictureStorage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function keptPicture(
  card: string,
  storage: PictureStorage | undefined = browserStorage(),
): string | undefined {
  const seen = thisVisit.get(card);
  if (seen) return seen;
  try {
    const stored = storage?.getItem(KEY(card));
    return stored && isAllowedCardImage(stored) ? stored : undefined;
  } catch {
    return undefined;
  }
}

export function rememberPicture(
  card: string,
  url: string,
  storage: PictureStorage | undefined = browserStorage(),
): void {
  if (!isAllowedCardImage(url) || keptPicture(card, storage) === url) return;
  thisVisit.set(card, url);
  try {
    storage?.setItem(KEY(card), url);
  } catch {}
  for (const listener of listeners) listener();
}

export function forgetPicture(
  card: string,
  url: string,
  storage: PictureStorage | undefined = browserStorage(),
): void {
  if (keptPicture(card, storage) !== url) return;
  thisVisit.delete(card);
  try {
    storage?.removeItem(KEY(card));
  } catch {}
  for (const listener of listeners) listener();
}

export function subscribePictures(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function pictureAddresses(kept: string | undefined, url: string | undefined): string[] {
  return [...new Set([kept, url].filter((a): a is string => !!a))];
}

export const PICTURE_RETRY_MS = 2_000;

export type PictureState = {
  loaded: string | undefined;
  failed: readonly string[];
  round: number;
  retried: boolean;
};

export const STARTING: PictureState = { loaded: undefined, failed: [], round: 0, retried: false };

export type PictureEvent =
  | { type: "loaded"; url: string }
  | { type: "failed"; url: string }
  | { type: "retry" }
  | { type: "shown-again" };

export function pictureReducer(state: PictureState, event: PictureEvent): PictureState {
  switch (event.type) {
    case "loaded":
      return { ...state, loaded: event.url, failed: [] };
    case "failed":
      if (state.failed.includes(event.url)) return state;
      return {
        ...state,
        loaded: state.loaded === event.url ? undefined : state.loaded,
        failed: [...state.failed, event.url],
      };
    case "retry":
      if (state.failed.length === 0 || state.retried) return state;
      return { ...state, failed: [], round: state.round + 1, retried: true };
    case "shown-again":
      if (state.failed.length === 0) return state;
      return { ...state, failed: [], round: state.round + 1 };
  }
}

export function pictureToShow(state: PictureState, addresses: readonly string[]): string | undefined {
  return state.loaded && addresses.includes(state.loaded) ? state.loaded : undefined;
}

export function pictureToAsk(state: PictureState, addresses: readonly string[]): string | undefined {
  if (pictureToShow(state, addresses)) return undefined;
  return addresses.find((a) => !state.failed.includes(a));
}

export function waitsForRetry(state: PictureState, addresses: readonly string[]): boolean {
  return (
    !state.retried &&
    addresses.length > 0 &&
    !pictureToShow(state, addresses) &&
    pictureToAsk(state, addresses) === undefined
  );
}

export function gaveUp(state: PictureState, addresses: readonly string[]): boolean {
  return (
    state.retried &&
    addresses.length > 0 &&
    !pictureToShow(state, addresses) &&
    pictureToAsk(state, addresses) === undefined
  );
}

export function retryAfterWait(ask: () => void): () => void {
  const timer = setTimeout(ask, PICTURE_RETRY_MS);
  return () => clearTimeout(timer);
}

type Listens = Pick<EventTarget, "addEventListener" | "removeEventListener">;

export function whenShownAgain(
  shown: () => void,
  doc: Listens & { visibilityState: string } = document,
  win: Listens = window,
): () => void {
  const again = () => {
    if (doc.visibilityState === "visible") shown();
  };
  doc.addEventListener("visibilitychange", again);
  win.addEventListener("pageshow", again);
  win.addEventListener("online", again);
  return () => {
    doc.removeEventListener("visibilitychange", again);
    win.removeEventListener("pageshow", again);
    win.removeEventListener("online", again);
  };
}
