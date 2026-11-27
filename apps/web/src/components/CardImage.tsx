"use client";

import { useEffect, useRef, useState } from "react";

/** The empty slab: an outlined, slab-shaped box. */
function Empty({ name }: { name: string }) {
  return <div className="slab-empty" role="img" aria-label={name} />;
}

function Slab({ url, name, dim }: { url: string; name: string; dim?: boolean }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const img = useRef<HTMLImageElement>(null);
  // An image already loaded (cached, or finished before this component hydrated) never fires onLoad again.
  useEffect(() => {
    if (img.current?.complete) setState(img.current.naturalWidth > 0 ? "ready" : "failed");
  }, []);
  if (state === "failed") return <Empty name={name} />;
  return (
    <div className="slab-wrap">
      {state === "loading" ? <div className="slab-empty" aria-hidden="true" /> : null}
      {/* biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt */}
      <img
        ref={img}
        className={dim ? "slab dim" : "slab"}
        src={url}
        alt={name}
        draggable={false}
        onLoad={() => setState("ready")}
        onError={() => setState("failed")}
        style={state === "ready" ? undefined : { position: "absolute", inset: 0, opacity: 0 }}
      />
    </div>
  );
}

/**
 * The Player's own Card, shown as Collector Crypt serves it, with nothing drawn around it. Until the image has loaded
 * (the slab comes from Collector Crypt's CDN through a redirect and can take a moment), and if it never does, an
 * outlined slab-shaped box holds its place, so the space is never simply blank. The state belongs to one address: a
 * new `url` is a new slab, loading from the start, never carrying over the last one's ready or failed.
 */
export function CardImage({ url, name, dim }: { url?: string; name: string; dim?: boolean }) {
  if (!url) return <Empty name={name} />;
  return <Slab key={url} url={url} name={name} dim={dim} />;
}
