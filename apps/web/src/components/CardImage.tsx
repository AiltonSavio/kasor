"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useReducer, useRef } from "react";
import {
  forgetPicture,
  gaveUp,
  pictureAddresses,
  pictureReducer,
  pictureToAsk,
  pictureToShow,
  rememberPicture,
  retryAfterWait,
  STARTING,
  waitsForRetry,
  whenShownAgain,
} from "@/lib/cardPicture";
import { useKeptPicture } from "@/lib/useKeptPicture";

function Empty({ name }: { name: string }) {
  return <div className="slab-empty" role="img" aria-label={name} />;
}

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
  // and each round is a new element (the key below), so this runs for every one of them. Before the paint: a picture the
  // browser already holds is shown on the slab's first frame, never after a frame of the empty outline.
  const element = src === undefined ? undefined : `${src}|${state.round}`;
  const settleIfLoaded = useEffectEvent((forElement: string | undefined) => {
    if (forElement !== undefined && src !== undefined && img.current?.complete) settle(img.current, src);
  });
  useLayoutEffect(() => {
    settleIfLoaded(element);
  }, [element]);

  const waiting = waitsForRetry(state, addresses);
  useEffect(() => {
    if (!waiting) return;
    return retryAfterWait(() => dispatch({ type: "retry" }));
  }, [waiting]);
  const givenUp = gaveUp(state, addresses);
  const sayGaveUp = useEffectEvent((given: boolean) => {
    if (given) onGaveUp?.(state.failed);
  });
  useEffect(() => {
    sayGaveUp(givenUp);
  }, [givenUp]);
  useEffect(() => whenShownAgain(() => dispatch({ type: "shown-again" })), []);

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
  const kept = useKeptPicture(card);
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
