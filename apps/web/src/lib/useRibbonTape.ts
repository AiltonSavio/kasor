"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { imageAt } from "@/app/token-pack/preview/theme";
import { useRibbon } from "./data/ribbon";
import type { Ribbon } from "./ribbon";
import type { TapeContent } from "./rip3d/ring";

/** The picture's address the Pack's seal reads too: a copy fetched without permission to read its pixels is not reused. */
function readableImage(image: string) {
  if (!image.startsWith("https://")) return image;
  const url = new URL(image);
  url.search += `${url.search ? "&" : "?"}kasor-seal=1`;
  return url.href;
}

/**
 * The ribbon ready to print: a token's picture loaded before its tape is drawn, so the mark never pops in. Undefined
 * until then; a picture that does not load leaves the words alone.
 */
export function useRibbonTape(ribbon: Ribbon | undefined): TapeContent | undefined {
  const src = ribbon && typeof ribbon.mark === "object" ? ribbon.mark.image : undefined;
  const [loaded, setLoaded] = useState<{ src: string; image?: HTMLImageElement }>();
  useEffect(() => {
    if (!src) return;
    let live = true;
    imageAt(readableImage(src)).then(
      (image) => live && setLoaded({ src, image }),
      () => live && setLoaded({ src }),
    );
    return () => {
      live = false;
    };
  }, [src]);
  const key = ribbon?.key;
  const text = ribbon?.text;
  const kasor = ribbon?.mark === "kasor";
  // One object per tape, so a ring redraws only when its words or mark change.
  return useMemo((): TapeContent | undefined => {
    if (key === undefined || text === undefined) return undefined;
    if (!src) return { key, text, mark: kasor ? "kasor" : undefined };
    if (loaded?.src !== src) return undefined;
    return { key: `${key}${loaded.image ? " +mark" : ""}`, text, mark: loaded.image };
  }, [key, text, kasor, src, loaded]);
}

/**
 * The opening scene's ribbon for a rip toward `destination` (none: Kasor's wordmark), as a getter: the scene reads it
 * each frame the ribbon shows, so a price that arrives late is printed then.
 */
export function useRibbonForScene(destination: string | undefined): () => TapeContent | undefined {
  const tape = useRibbonTape(useRibbon({ destination: destination ?? null }));
  const latest = useRef(tape);
  latest.current = tape;
  return useRef(() => latest.current).current;
}
