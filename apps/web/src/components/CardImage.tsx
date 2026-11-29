"use client";

import { useEffect, useReducer, useRef, useSyncExternalStore } from "react";
import {
  forgetPicture,
  gaveUp,
  keptPicture,
  PICTURE_RETRY_MS,
  pictureAddresses,
  pictureReducer,
  pictureToAsk,
  pictureToShow,
  rememberPicture,
  STARTING,
  subscribePictures,
  waitsForRetry,
} from "@/lib/cardPicture";

/** The empty slab: an outlined, slab-shaped box. */
function Empty({ name }: { name: string }) {
  return <div className="slab-empty" role="img" aria-label={name} />;
}

/**
 * One slab. It asks for `kept` (the address this browser already loaded for the Card) before `url` (the address the data
 * names this time), shows the first that loads and stays on it: data read again without an address, or with another one,
 * changes nothing on screen. An address that fails gives way to the next at once; when none is left the slab asks again
 * once after a short wait, and each time the screen is shown again.
 */
export function CardPicture({
  url,
  kept,
  name,
  dim,
  onLoaded,
  onGaveUp,
}: {
  url: string | undefined;
  kept: string | undefined;
  name: string;
  dim?: boolean;
  onLoaded?: (url: string) => void;
  /** Every address failed, was asked again after the wait and failed again. */
  onGaveUp?: (failed: readonly string[]) => void;
}) {
  const [state, dispatch] = useReducer(pictureReducer, STARTING);
  const addresses = pictureAddresses(kept, url);
  const shown = pictureToShow(state, addresses);
  const src = shown ?? pictureToAsk(state, addresses);
  const img = useRef<HTMLImageElement>(null);
  const settle = (el: HTMLImageElement, address: string) => {
    if (el.naturalWidth > 0) {
      dispatch({ type: "loaded", url: address });
      onLoaded?.(address);
    } else {
      dispatch({ type: "failed", url: address });
    }
  };
  // An image already loaded (cached, or finished before this component hydrated) never fires onLoad again. Each address
  // and each round is a new element (the key below), so this runs for every one of them.
  const element = src === undefined ? undefined : `${src}|${state.round}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each new image element
  useEffect(() => {
    if (src !== undefined && img.current?.complete) settle(img.current, src);
  }, [element]);

  const waiting = waitsForRetry(state, addresses);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => dispatch({ type: "retry" }), PICTURE_RETRY_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  const givenUp = gaveUp(state, addresses);
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once, when the slab gives up
  useEffect(() => {
    if (givenUp) onGaveUp?.(state.failed);
  }, [givenUp]);
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") dispatch({ type: "shown-again" });
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("pageshow", again);
    window.addEventListener("online", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("pageshow", again);
      window.removeEventListener("online", again);
    };
  }, []);

  if (src === undefined) return <Empty name={name} />;
  return (
    <div className="slab-wrap">
      {shown ? null : <div className="slab-empty" aria-hidden="true" />}
      {/* biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt */}
      <img
        key={element}
        ref={img}
        className={dim ? "slab dim" : "slab"}
        src={src}
        alt={name}
        draggable={false}
        onLoad={(e) => settle(e.currentTarget, src)}
        onError={() => dispatch({ type: "failed", url: src })}
        style={shown ? undefined : { position: "absolute", inset: 0, opacity: 0 }}
      />
    </div>
  );
}

const noPicture = () => undefined;

/**
 * The Player's own Card, shown as Collector Crypt serves it, with nothing drawn around it. Until the image has loaded
 * (the slab comes from Collector Crypt's CDN through a redirect and can take a moment), and if it never does, an
 * outlined slab-shaped box holds its place, so the space is never simply blank.
 *
 * The picture belongs to the Card (`card` is its address), not to the `url` its data names on this read: the address that
 * loaded is kept in this browser and every slab of that Card asks for it first, so a picture the Player has already seen
 * does not go missing when the data is read again without an address or with another one.
 */
export function CardImage({
  card,
  url,
  name,
  dim,
}: {
  card: string;
  url?: string;
  name: string;
  dim?: boolean;
}) {
  // The browser's memory is not the server's: the first render shows what the data names, as the server did.
  const kept = useSyncExternalStore(subscribePictures, () => keptPicture(card), noPicture);
  return (
    <CardPicture
      key={card}
      url={url}
      kept={kept}
      name={name}
      dim={dim}
      onLoaded={(address) => rememberPicture(card, address)}
      onGaveUp={(failed) => {
        for (const address of failed) forgetPicture(card, address);
      }}
    />
  );
}
