"use client";

import { lazy, type ReactNode, Suspense, useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { displayName } from "@/lib/cardName";
import { useKeptPicture } from "@/lib/useKeptPicture";

/** The large picture, loaded on the first tap: most visits never open it. */
const Lightbox = lazy(() => import("./CardLightbox").then((m) => ({ default: m.Lightbox })));

export function CardZoom({
  card,
  url: named,
  name,
  children,
}: {
  card: string;
  url?: string;
  name: string;
  children: ReactNode;
}) {
  const url = useKeptPicture(card) ?? named;
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const source = useCallback(
    () => box.current?.querySelector<HTMLElement>("img.slab") ?? box.current ?? undefined,
    [],
  );
  return (
    <div ref={box} className="card-zoom">
      {children}
      {url ? (
        <button
          type="button"
          className="card-zoom-hit"
          aria-label={`Show ${displayName(name, undefined)} large`}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        />
      ) : null}
      {open && url
        ? createPortal(
            <Suspense fallback={null}>
              <Lightbox url={url} name={name} source={source} onClosed={() => setOpen(false)} />
            </Suspense>,
            document.body,
          )
        : null}
    </div>
  );
}
