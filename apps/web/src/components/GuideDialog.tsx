"use client";

import { type PointerEvent, type ReactNode, type TouchEvent, useEffect, useRef } from "react";
import { sidewaysMove } from "@/lib/guideState";
import { showQuietly } from "@/lib/quietFocus";
import { useFullScreenFlow } from "./useNav";

/** How it works' full-screen frame, shared by the overview and each story. */
export function StoryClose({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="story-x" aria-label="Close" onClick={onClick}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </button>
  );
}

export function StoryDialog({
  onCancel,
  onPointerDownCapture,
  onTouchStart,
  onTouchEnd,
  children,
}: {
  onCancel: () => void;
  onPointerDownCapture?: (e: PointerEvent<HTMLDialogElement>) => void;
  onTouchStart?: (e: TouchEvent) => void;
  onTouchEnd?: (e: TouchEvent) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useFullScreenFlow("guide");
  useEffect(() => {
    const d = ref.current;
    if (d) showQuietly(d);
    document.documentElement.classList.add("dialog-open");
    // a sideways move is the guide's swipe: the browser must not treat it as its own gesture (React's touch handlers are
    // passive, so this one is added by hand)
    let from: { x: number; y: number } | undefined;
    const start = (e: globalThis.TouchEvent) => {
      const t = e.touches[0];
      from = e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : undefined;
    };
    const move = (e: globalThis.TouchEvent) => {
      const t = e.touches[0];
      if (from && t && e.cancelable && sidewaysMove(t.clientX - from.x, t.clientY - from.y))
        e.preventDefault();
    };
    d?.addEventListener("touchstart", start, { passive: true });
    d?.addEventListener("touchmove", move, { passive: false });
    return () => {
      d?.removeEventListener("touchstart", start);
      d?.removeEventListener("touchmove", move);
      document.documentElement.classList.remove("dialog-open");
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="story"
      aria-label="How it works"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onPointerDownCapture={onPointerDownCapture}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {children}
    </dialog>
  );
}
