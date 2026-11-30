import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CardImage, CardPicture } from "../src/components/CardImage";
import {
  forgetPicture,
  gaveUp,
  keptPicture,
  PICTURE_RETRY_MS,
  type PictureState,
  pictureReducer,
  pictureToAsk,
  pictureToShow,
  rememberPicture,
  retryAfterWait,
  STARTING,
  subscribePictures,
  waitsForRetry,
  whenShownAgain,
} from "../src/lib/cardPicture";
import { fetchCardImage, fetchRecordPicture } from "../src/lib/cards";

// The Card of the desktop run that reproduced ticket 54 on main f851b81 (devnet, a Core asset, 2026-11-29): what the
// pull gave for its picture, and what its Arweave metadata names.
const CARD = "BfR29tw1567NMYz28t8Ax3iqU4KkLhLiBDr1YjyTeUnE";
const METADATA = "https://arweave.net/qxGHZ1GlVmYVARdmaT4OWYzhuS7-nIrnkVkFz2hBx48";
const FROM_PULL = "https://dq63y5568o1bp.cloudfront.net/MpIP2dwX9IGWJUg5bUQ68GrM76Itf_Z4hR5TRDk1nQU";
const FROM_METADATA = "https://arweave.net/original-of-the-same-slab";

function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const run = (events: Parameters<typeof pictureReducer>[1][], from: PictureState = STARTING) =>
  events.reduce(pictureReducer, from);

describe("ticket 54: the picture after the borrow", () => {
  // Not a regression test: the metadata read behaves as it did on main. It records what the cause looks like to the app.
  it("as before: when Arweave refuses the metadata read (429), that read gives no address for the picture", async () => {
    const refused = (async () =>
      new Response("Rate limit exceeded.", {
        status: 429,
        headers: { "retry-after": "80" },
      })) as typeof fetch;
    expect(await fetchCardImage(METADATA, { fetch: refused, storage: memoryStorage() })).toBeUndefined();
  });

  it("Collector Crypt's record, through our own route, names the picture a Card new to this browser asks for", async () => {
    const asked: string[] = [];
    const answer = (body: unknown, status = 200) =>
      (async (url: RequestInfo | URL) => {
        asked.push(String(url));
        return new Response(JSON.stringify(body), { status });
      }) as typeof fetch;
    expect(await fetchRecordPicture(CARD, { fetch: answer({ facts: [], imageUrl: FROM_PULL }) })).toBe(
      FROM_PULL,
    );
    expect(asked).toEqual([`/api/cards/${CARD}/picture`]);
    expect(await fetchRecordPicture(CARD, { fetch: answer({ facts: [] }) })).toBeUndefined();
    expect(await fetchRecordPicture(CARD, { fetch: answer({ imageUrl: 7 }) })).toBeUndefined();
    expect(await fetchRecordPicture(CARD, { fetch: answer({ error: "Not found" }, 404) })).toBeUndefined();
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    expect(await fetchRecordPicture(CARD, { fetch: down })).toBeUndefined();
  });

  it("a Card whose data comes back without the address keeps the picture this browser already loaded for it", () => {
    const html = renderToStaticMarkup(<CardPicture url={undefined} kept={FROM_PULL} name="Machamp" />);
    expect(html).toContain(`src="${FROM_PULL}"`);
    expect(html).toContain('alt="Machamp"');
  });

  it("when the data names another address for the same Card, the picture already loaded is the one asked for", () => {
    const html = renderToStaticMarkup(<CardPicture url={FROM_METADATA} kept={FROM_PULL} name="Machamp" />);
    expect(html).toContain(`src="${FROM_PULL}"`);
    expect(html).not.toContain(FROM_METADATA);
  });

  it("a Card this browser has no picture for asks for the data's address, and shows the empty slab without one", () => {
    expect(
      renderToStaticMarkup(<CardPicture url={FROM_METADATA} kept={undefined} name="Machamp" />),
    ).toContain(`src="${FROM_METADATA}"`);
    const empty = renderToStaticMarkup(<CardPicture url={undefined} kept={undefined} name="Machamp" />);
    expect(empty).not.toContain("<img");
    expect(empty).toContain('aria-label="Machamp"');
  });

  it("CardImage shows the data's address on the server and while the page hydrates (the browser's memory is read after)", () => {
    const html = renderToStaticMarkup(<CardImage card={CARD} url={FROM_METADATA} name="Machamp" />);
    expect(html).toContain(`src="${FROM_METADATA}"`);
  });
});

describe("the picture a browser keeps for each Card", () => {
  it("is the address that loaded, kept per Card in the browser's storage", () => {
    const storage = memoryStorage();
    expect(keptPicture(CARD, storage)).toBeUndefined();
    rememberPicture(CARD, FROM_PULL, storage);
    expect(keptPicture(CARD, storage)).toBe(FROM_PULL);
    expect(keptPicture("AnotherCard1111111111111111111111111111111", storage)).toBeUndefined();
    expect(storage.getItem(`card-margin:picture:${CARD}`)).toBe(FROM_PULL);
  });

  // The dev screens pair real devnet mints with a fixture image of the app's own: kept, it would be shown for the real Card.
  it("is only ever an https address on a host the app shows Card pictures from", () => {
    const storage = memoryStorage();
    const card = "FixtureCard111111111111111111111111111111111";
    for (const url of [
      "/slab-glimmer-otter.webp",
      "https://elsewhere.example/a.jpg",
      "http://arweave.net/x",
    ]) {
      rememberPicture(card, url, storage);
      expect(keptPicture(card, storage)).toBeUndefined();
    }
    rememberPicture(card, "https://arweave.net/x", storage);
    expect(keptPicture(card, storage)).toBe("https://arweave.net/x");
  });

  it("is not read back either when storage holds an address from another host", () => {
    const storage = memoryStorage();
    const card = "TamperedCard11111111111111111111111111111111";
    storage.setItem(`card-margin:picture:${card}`, "https://elsewhere.example/a.jpg");
    expect(keptPicture(card, storage)).toBeUndefined();
    storage.setItem(`card-margin:picture:${card}`, FROM_PULL);
    expect(keptPicture(card, storage)).toBe(FROM_PULL);
  });

  it("is still kept for this visit when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    const card = "BlockedStorageCard11111111111111111111111111";
    rememberPicture(card, FROM_PULL, blocked);
    expect(keptPicture(card, blocked)).toBe(FROM_PULL);
  });

  it("is forgotten when that address no longer loads, so the Card's metadata is asked again; another address is left alone", () => {
    const storage = memoryStorage();
    const card = "ForgottenCard1111111111111111111111111111111";
    rememberPicture(card, FROM_PULL, storage);
    forgetPicture(card, FROM_METADATA, storage);
    expect(keptPicture(card, storage)).toBe(FROM_PULL);
    forgetPicture(card, FROM_PULL, storage);
    expect(keptPicture(card, storage)).toBeUndefined();
    expect(storage.getItem(`card-margin:picture:${card}`)).toBeNull();
  });

  it("tells every slab of that Card on screen when it changes, and not when the same address loads again", () => {
    const storage = memoryStorage();
    const card = "ListenerCard11111111111111111111111111111111";
    let told = 0;
    const stop = subscribePictures(() => told++);
    rememberPicture(card, FROM_PULL, storage);
    rememberPicture(card, FROM_PULL, storage);
    expect(told).toBe(1);
    stop();
    rememberPicture(card, FROM_METADATA, storage);
    expect(told).toBe(1);
  });
});

describe("which address a slab asks for and shows", () => {
  const both = [FROM_PULL, FROM_METADATA];

  it("asks for the first address and shows nothing until it has loaded", () => {
    expect(pictureToAsk(STARTING, both)).toBe(FROM_PULL);
    expect(pictureToShow(STARTING, both)).toBeUndefined();
  });

  it("shows the address that loaded and asks for nothing more", () => {
    const s = run([{ type: "loaded", url: FROM_PULL }]);
    expect(pictureToShow(s, both)).toBe(FROM_PULL);
    expect(pictureToAsk(s, both)).toBeUndefined();
  });

  it("keeps the picture that loaded when the data then names another address", () => {
    const s = run([{ type: "loaded", url: FROM_PULL }]);
    // the Loan screen's read: the pull's address is the kept one, the metadata's the new one
    expect(pictureToShow(s, [FROM_PULL, FROM_METADATA])).toBe(FROM_PULL);
    // and a read that returns no address at all
    expect(pictureToShow(s, [FROM_PULL])).toBe(FROM_PULL);
  });

  it("goes to the next address at once when the first fails", () => {
    const s = run([{ type: "failed", url: FROM_PULL }]);
    expect(pictureToAsk(s, both)).toBe(FROM_METADATA);
    expect(waitsForRetry(s, both)).toBe(false);
    const loaded = run([{ type: "loaded", url: FROM_METADATA }], s);
    expect(pictureToShow(loaded, both)).toBe(FROM_METADATA);
  });
});

describe("a picture that fails to load", () => {
  const one = [FROM_METADATA];

  it("is asked for again once, after a short wait, with a new request", () => {
    const failed = run([{ type: "failed", url: FROM_METADATA }]);
    expect(pictureToAsk(failed, one)).toBeUndefined();
    expect(waitsForRetry(failed, one)).toBe(true);
    const again = run([{ type: "retry" }], failed);
    expect(pictureToAsk(again, one)).toBe(FROM_METADATA);
    expect(again.round).toBe(failed.round + 1);
    expect(pictureToShow(run([{ type: "loaded", url: FROM_METADATA }], again), one)).toBe(FROM_METADATA);
  });

  it("is not asked for on a timer a second time: the slab has given up on it until the screen is shown again", () => {
    const once = run([{ type: "failed", url: FROM_METADATA }]);
    expect(gaveUp(once, one)).toBe(false);
    const twice = run([{ type: "retry" }, { type: "failed", url: FROM_METADATA }], once);
    expect(gaveUp(twice, one)).toBe(true);
    expect(gaveUp(run([{ type: "shown-again" }], twice), one)).toBe(false);
    expect(waitsForRetry(twice, one)).toBe(false);
    expect(pictureToAsk(twice, one)).toBeUndefined();
    expect(run([{ type: "retry" }], twice)).toEqual(twice);
  });

  it("is asked for again when the screen is shown again, as often as that happens", () => {
    const twice = run([
      { type: "failed", url: FROM_METADATA },
      { type: "retry" },
      { type: "failed", url: FROM_METADATA },
    ]);
    const shown = run([{ type: "shown-again" }], twice);
    expect(pictureToAsk(shown, one)).toBe(FROM_METADATA);
    expect(shown.round).toBe(twice.round + 1);
    const later = run([{ type: "failed", url: FROM_METADATA }, { type: "shown-again" }], shown);
    expect(pictureToAsk(later, one)).toBe(FROM_METADATA);
  });

  it("starts over from the first address on a retry", () => {
    const both = [FROM_PULL, FROM_METADATA];
    const failed = run([
      { type: "failed", url: FROM_PULL },
      { type: "failed", url: FROM_METADATA },
    ]);
    expect(waitsForRetry(failed, both)).toBe(true);
    expect(pictureToAsk(run([{ type: "retry" }], failed), both)).toBe(FROM_PULL);
  });

  it("asks for a new address the data names after the others failed, without waiting", () => {
    const failed = run([{ type: "failed", url: FROM_PULL }]);
    expect(pictureToAsk(failed, [FROM_PULL])).toBeUndefined();
    expect(pictureToAsk(failed, [FROM_PULL, FROM_METADATA])).toBe(FROM_METADATA);
  });

  it("leaves a picture that has loaded alone: no retry, and nothing asked when the screen is shown again", () => {
    const loaded = run([{ type: "loaded", url: FROM_METADATA }]);
    expect(waitsForRetry(loaded, one)).toBe(false);
    expect(run([{ type: "shown-again" }, { type: "retry" }], loaded)).toEqual(loaded);
  });

  // Review of ddc81d1: with A loaded and the slab's addresses now [B], a failing B was never asked again. Asking again
  // depends only on what has failed, so the component has nothing to pass that could be out of date.
  it("is asked for again although another address, no longer the Card's, had loaded before", () => {
    const other = [FROM_PULL];
    const failed = run([
      { type: "loaded", url: FROM_METADATA },
      { type: "failed", url: FROM_PULL },
    ]);
    expect(pictureToShow(failed, other)).toBeUndefined();
    expect(waitsForRetry(failed, other)).toBe(true);
    const again = run([{ type: "retry" }], failed);
    expect(pictureToAsk(again, other)).toBe(FROM_PULL);
    expect(again.round).toBe(failed.round + 1);
    const twice = run([{ type: "failed", url: FROM_PULL }], again);
    expect(gaveUp(twice, other)).toBe(true);
    expect(pictureToAsk(run([{ type: "shown-again" }], twice), other)).toBe(FROM_PULL);
  });

  it("stops showing an address that had loaded when its image then fails", () => {
    const failed = run([
      { type: "loaded", url: FROM_PULL },
      { type: "failed", url: FROM_PULL },
    ]);
    expect(pictureToShow(failed, [FROM_PULL, FROM_METADATA])).toBeUndefined();
    expect(pictureToAsk(failed, [FROM_PULL, FROM_METADATA])).toBe(FROM_METADATA);
  });

  it("has nothing to retry when there is no address at all", () => {
    expect(waitsForRetry(STARTING, [])).toBe(false);
    expect(pictureToAsk(STARTING, [])).toBeUndefined();
  });
});

describe("when a slab asks again", () => {
  afterEach(() => vi.useRealTimers());

  it("the wait after a failure is two seconds, and a slab that has gone from the screen never asks", () => {
    vi.useFakeTimers();
    let asked = 0;
    retryAfterWait(() => asked++);
    vi.advanceTimersByTime(PICTURE_RETRY_MS - 1);
    expect(asked).toBe(0);
    vi.advanceTimersByTime(1);
    expect(asked).toBe(1);
    expect(PICTURE_RETRY_MS).toBe(2000);

    const cancel = retryAfterWait(() => asked++);
    cancel();
    vi.advanceTimersByTime(PICTURE_RETRY_MS * 2);
    expect(asked).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the screen is shown again when the page becomes visible, comes back from the browser's history or the connection returns", () => {
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const win = new EventTarget();
    let shown = 0;
    const stop = whenShownAgain(() => shown++, doc, win);
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("pageshow"));
    win.dispatchEvent(new Event("online"));
    expect(shown).toBe(3);
    // going to the background is not being shown
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("online"));
    expect(shown).toBe(3);
    doc.visibilityState = "visible";
    stop();
    doc.dispatchEvent(new Event("visibilitychange"));
    win.dispatchEvent(new Event("pageshow"));
    win.dispatchEvent(new Event("online"));
    expect(shown).toBe(3);
  });
});
