"use client";

import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { displayName } from "@/lib/cardName";
import { flipTransform, TAP_SLOP } from "@/lib/cardZoom";
import { showQuietly } from "@/lib/quietFocus";
import { backdropLevel, releaseCloses, sheetOffset } from "@/lib/sheetDrag";
import { useKeptPicture } from "@/lib/useKeptPicture";

const OPEN_MS = 380;
/** Exits take about 0.6x of the entrance. */
const CLOSE_MS = 240;
const FADE_MS = 140;
const EASE_TRAVEL = "cubic-bezier(0.32, 0.72, 0, 1)";

/**
 * A Card's slab (children) that opens large when tapped: the page dims and the Card lifts out of it to the middle of the
 * screen, as the same object moving (the small one is hidden meanwhile). A tap anywhere, Escape, the phone's back button or a
 * swipe down puts it back. Under reduced motion it cross-fades instead of travelling. A Card with no picture does not open.
 * The large picture is the one the slab shows: the address this browser keeps for the Card (`card` is its address) before
 * the one the data names.
 */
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
            <Lightbox url={url} name={name} source={source} onClosed={() => setOpen(false)} />,
            document.body,
          )
        : null}
    </div>
  );
}

function Lightbox({
  url,
  name,
  source,
  onClosed,
}: {
  url: string;
  name: string;
  source: () => HTMLElement | undefined;
  onClosed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const closing = useRef(false);
  const reduce = useRef(false);
  const token = useRef(`${Date.now()}-${Math.random()}`);
  // The page behind re-renders while the Card is open (prices tick): the open and close below must not start again with it.
  const sourceRef = useRef(source);
  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    sourceRef.current = source;
    onClosedRef.current = onClosed;
  });

  /** Plays the Card back onto the small one (or fades it), then closes. Reached through `popstate` only. */
  const finish = useCallback(() => {
    const d = dialog.current;
    const im = img.current;
    if (!d || !im || closing.current) return;
    closing.current = true;
    const from = getComputedStyle(im).transform;
    im.style.transform = "";
    const at = im.getBoundingClientRect();
    const target = sourceRef.current()?.getBoundingClientRect();
    const dimNow = getComputedStyle(d).getPropertyValue("--zoom-dim") || "1";
    const done = () => {
      sourceRef.current()?.classList.remove("zoom-source");
      d.close();
      onClosedRef.current();
    };
    const travel = !reduce.current && target && target.width > 0;
    const card = travel
      ? im.animate(
          [{ transform: from === "none" ? "none" : from }, { transform: flipTransform(target, at) }],
          { duration: CLOSE_MS, easing: EASE_TRAVEL, fill: "forwards" },
        )
      : im.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, fill: "forwards" });
    d.animate([{ "--zoom-dim": dimNow }, { "--zoom-dim": "0" }], {
      duration: travel ? CLOSE_MS : FADE_MS,
      fill: "forwards",
    });
    d.querySelector(".card-lightbox-close")?.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: FADE_MS,
      fill: "forwards",
    });
    card.finished.then(done, done);
  }, []);

  /** Every way of closing goes back one step in history, so the phone's back button and the rest share one path. */
  const requestClose = useCallback(() => {
    if (closing.current) return;
    if (window.history.state?.cardZoom === token.current) window.history.back();
    else finish();
  }, [finish]);

  useEffect(() => {
    const d = dialog.current;
    const im = img.current;
    if (!d || !im) return;
    reduce.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    showQuietly(d);
    document.documentElement.classList.add("dialog-open");
    // One history step for this open Card, so the phone's back button closes it (React may run this effect twice in dev).
    if (window.history.state?.cardZoom !== token.current)
      window.history.pushState({ cardZoom: token.current }, "");
    const small = sourceRef.current();
    let cancelled = false;
    (async () => {
      await im.decode().catch(() => undefined);
      if (cancelled) return;
      const from = small?.getBoundingClientRect();
      small?.classList.add("zoom-source");
      d.classList.add("shown");
      if (reduce.current || !from || from.width === 0) {
        im.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });
        d.animate([{ "--zoom-dim": "0" }, { "--zoom-dim": "1" }], { duration: FADE_MS });
        return;
      }
      im.animate([{ transform: flipTransform(from, im.getBoundingClientRect()) }, { transform: "none" }], {
        duration: OPEN_MS,
        easing: EASE_TRAVEL,
      });
      d.animate([{ "--zoom-dim": "0" }, { "--zoom-dim": "1" }], {
        duration: OPEN_MS * 0.7,
        easing: "ease-out",
      });
    })().catch(() => {
      // An animation the browser refuses leaves the Card shown without it.
    });
    window.addEventListener("popstate", finish);
    return () => {
      cancelled = true;
      window.removeEventListener("popstate", finish);
      document.documentElement.classList.remove("dialog-open");
      small?.classList.remove("zoom-source");
    };
  }, [finish]);

  // A drag down moves the Card with the finger and lifts the dim; released far or fast enough it closes, otherwise it
  // settles back. A press that hardly moved is a tap, which closes.
  const onPointerDown = (e: PointerEvent<HTMLDialogElement>) => {
    const d = dialog.current;
    const im = img.current;
    if (!d || !im || closing.current || (e.target as HTMLElement).closest(".card-lightbox-close")) return;
    const id = e.pointerId;
    const y0 = e.clientY;
    const x0 = e.clientX;
    let moved = false;
    let last = { dy: 0, t: performance.now(), velocity: 0 };
    const move = (m: globalThis.PointerEvent) => {
      if (m.pointerId !== id) return;
      if (!moved && Math.hypot(m.clientX - x0, m.clientY - y0) < TAP_SLOP) return;
      moved = true;
      const dy = sheetOffset(m.clientY - y0);
      const now = performance.now();
      last = { dy, t: now, velocity: (dy - last.dy) / Math.max(now - last.t, 1) };
      im.style.transform = `translateY(${dy}px)`;
      d.style.setProperty("--zoom-dim", String(backdropLevel(dy, window.innerHeight * 0.6)));
    };
    const end = (u: globalThis.PointerEvent) => {
      if (u.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (!moved) {
        if (u.type === "pointerup") requestClose();
        return;
      }
      const velocity = performance.now() - last.t > 80 ? 0 : last.velocity;
      if (releaseCloses(last.dy, velocity, im.getBoundingClientRect().height)) {
        requestClose();
        return;
      }
      im.animate([{ transform: `translateY(${last.dy}px)` }, { transform: "none" }], {
        duration: 220,
        easing: EASE_TRAVEL,
      });
      im.style.transform = "";
      d.style.removeProperty("--zoom-dim");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  return (
    <dialog
      ref={dialog}
      className="card-lightbox"
      aria-label={displayName(name, undefined)}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      onPointerDown={onPointerDown}
    >
      {/* biome-ignore lint/performance/noImgElement: the Player's own Card from Collector Crypt, as on the page */}
      <img
        ref={img}
        className="card-lightbox-card"
        src={url}
        alt={displayName(name, undefined)}
        draggable={false}
      />
      <button type="button" className="card-lightbox-close" aria-label="Close" onClick={requestClose}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      </button>
    </dialog>
  );
}
