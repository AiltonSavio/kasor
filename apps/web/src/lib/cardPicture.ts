import { isAllowedCardImage } from "./rip3d/cardImage";

/**
 * A Card's picture has more than one address: Collector Crypt's own (given with the pull) and the one its metadata on Arweave
 * names, which is read again on every screen and can be refused (Arweave answered 429 to that read in the run that
 * reproduced the phone test of 2026-11-29, and the Card on loan was shown as an empty slab until a reload). So the browser
 * keeps, per Card, the address that last loaded, and a slab asks for that one first whatever the data names this time.
 */
const KEY = (card: string) => `card-margin:picture:${card}`;

type PictureStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What loaded during this visit, so a browser that blocks storage still keeps a Card's picture from one screen to the next. */
const thisVisit = new Map<string, string>();
const listeners = new Set<() => void>();

function browserStorage(): PictureStorage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/**
 * The address of the picture that last loaded for this Card in this browser. Storage can hold what the app did not put
 * there, so only an address on a host the app shows Card pictures from is read back.
 */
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

/**
 * Called when a Card's picture has loaded: that address is the one its slabs ask for from now on. Only an address on a host
 * the app shows Card pictures from is kept: a fixture image of the app's own, shown for a real mint on a dev screen, must
 * not become that Card's picture.
 */
export function rememberPicture(
  card: string,
  url: string,
  storage: PictureStorage | undefined = browserStorage(),
): void {
  if (!isAllowedCardImage(url) || keptPicture(card, storage) === url) return;
  thisVisit.set(card, url);
  try {
    storage?.setItem(KEY(card), url);
  } catch {
    // kept for this visit only
  }
  for (const listener of listeners) listener();
}

/**
 * Called when a slab has given up on an address. If it is the one kept for the Card it is kept no longer: the next read of
 * the Card looks its picture up again (Collector Crypt's record, then its metadata) instead of naming one that has stopped
 * loading.
 */
export function forgetPicture(
  card: string,
  url: string,
  storage: PictureStorage | undefined = browserStorage(),
): void {
  if (keptPicture(card, storage) !== url) return;
  thisVisit.delete(card);
  try {
    storage?.removeItem(KEY(card));
  } catch {
    // nothing was kept there
  }
  for (const listener of listeners) listener();
}

export function subscribePictures(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The addresses a slab may ask for, best first: the one this browser keeps for the Card, then the one the data names. */
export function pictureAddresses(kept: string | undefined, url: string | undefined): string[] {
  return [...new Set([kept, url].filter((a): a is string => !!a))];
}

/** How long a slab waits before it asks once more for a picture that failed. */
export const PICTURE_RETRY_MS = 2_000;

export type PictureState = {
  /** The address that has loaded in this slab. */
  loaded: string | undefined;
  /** The addresses that failed since the last time they were all asked for. */
  failed: readonly string[];
  /** Counts each time the slab starts over: a new round is a new image element, so the browser asks again. */
  round: number;
  /** The one retry on a timer has been used. */
  retried: boolean;
};

export const STARTING: PictureState = { loaded: undefined, failed: [], round: 0, retried: false };

export type PictureEvent =
  | { type: "loaded"; url: string }
  | { type: "failed"; url: string }
  /** The short wait after a failure is over. */
  | { type: "retry" }
  /** The screen is in front of the Player again (the tab or the phone woke, or the connection came back). */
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
    // Both start over whenever something has failed since the last load (a load empties `failed`). They do not look at
    // `loaded`: an address that loaded earlier may no longer be one of the slab's, and then shows nothing.
    case "retry":
      if (state.failed.length === 0 || state.retried) return state;
      return { ...state, failed: [], round: state.round + 1, retried: true };
    case "shown-again":
      if (state.failed.length === 0) return state;
      return { ...state, failed: [], round: state.round + 1 };
  }
}

/** The address on screen: the one that loaded here, for as long as it is still one of the Card's. */
export function pictureToShow(state: PictureState, addresses: readonly string[]): string | undefined {
  return state.loaded && addresses.includes(state.loaded) ? state.loaded : undefined;
}

/** The address being asked for behind the empty slab: the first that has not failed, when none has loaded. */
export function pictureToAsk(state: PictureState, addresses: readonly string[]): string | undefined {
  if (pictureToShow(state, addresses)) return undefined;
  return addresses.find((a) => !state.failed.includes(a));
}

/** Every address failed and the retry on a timer is still to come. */
export function waitsForRetry(state: PictureState, addresses: readonly string[]): boolean {
  return (
    !state.retried &&
    addresses.length > 0 &&
    !pictureToShow(state, addresses) &&
    pictureToAsk(state, addresses) === undefined
  );
}

/** Every address failed again after the wait: nothing more is asked until the screen is shown again. */
export function gaveUp(state: PictureState, addresses: readonly string[]): boolean {
  return (
    state.retried &&
    addresses.length > 0 &&
    !pictureToShow(state, addresses) &&
    pictureToAsk(state, addresses) === undefined
  );
}

/** Runs `ask` once the wait after a failure is over. The returned function cancels it (the slab left the screen). */
export function retryAfterWait(ask: () => void): () => void {
  const timer = setTimeout(ask, PICTURE_RETRY_MS);
  return () => clearTimeout(timer);
}

type Listens = Pick<EventTarget, "addEventListener" | "removeEventListener">;

/**
 * Runs `shown` each time the screen is in front of the Player again: the page becomes visible (another tab, the phone
 * waking), comes back from the browser's history, or the connection returns. Never while the page is in the background.
 * The returned function stops listening.
 */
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
