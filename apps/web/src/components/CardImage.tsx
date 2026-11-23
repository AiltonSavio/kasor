"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The Player's own Card, shown as Collector Crypt serves it, with nothing drawn around it. Until the image has loaded
 * (the slab comes from Collector Crypt's CDN through a redirect and can take a moment), and if it never does, an
 * outlined slab-shaped box holds its place, so the space is never simply blank.
 */
export function CardImage({ url, name, dim }: { url?: string; name: string; dim?: boolean }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const img = useRef<HTMLImageElement>(null);
  // An image already loaded (cached, or finished before this component hydrated) never fires onLoad again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: checked again when the address changes
  useEffect(() => {
    if (img.current?.complete) setState(img.current.naturalWidth > 0 ? "ready" : "failed");
  }, [url]);
  if (!url || state === "failed") return <div className="slab-empty" role="img" aria-label={name} />;
  return (
    <div className="slab-wrap">
      {state === "loading" ? <div className="slab-empty" aria-hidden="true" /> : null}
      {/* biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt */}
      <img
        ref={img}
        className={dim ? "slab dim" : "slab"}
        src={url}
        alt={name}
        onLoad={() => setState("ready")}
        onError={() => setState("failed")}
        style={state === "ready" ? undefined : { position: "absolute", inset: 0, opacity: 0 }}
      />
    </div>
  );
}
