"use client";

import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { showQuietly } from "@/lib/quietFocus";
import { backdropLevel, releaseCloses, sheetOffset } from "@/lib/sheetDrag";

/**
 * The one dialog of the app: a real `<dialog>` opened with `showModal()`, so the page behind is inert (focus cannot
 * leave the dialog and Tab cycles inside it), a dimmed `::backdrop`, and focus goes back to what opened it on close.
 * Escape and a click on the backdrop close it; the page behind does not scroll (and does not shift, because the
 * scrollbar gutter is reserved). On a wide screen it is centred and never taller than the window, its body scrolling
 * inside; on a phone it is a bottom sheet as tall as its content (at most the window), which the grabber and the heading
 * drag down: past a threshold, or a quick flick, it closes; otherwise it snaps back.
 */
export function Dialog({
  open,
  title,
  onClose,
  tall,
  pinned,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  /** On a phone, fill most of the window instead of fitting the content (Connect wallet). */
  tall?: boolean;
  /** The content manages its own scrolling and pins its actions (the borrow sheet). */
  pinned?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) showQuietly(dialog);
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    document.documentElement.classList.add("dialog-open");
    return () => document.documentElement.classList.remove("dialog-open");
  }, [open]);

  const onCancel = (e: { preventDefault: () => void }) => {
    e.preventDefault(); // the parent decides: closing goes through `open`
    onClose();
  };

  // Tab wraps inside the dialog: from the last control to the first, and Shift+Tab from the first to the last.
  const onKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== "Tab") return;
    const controls = [
      ...e.currentTarget.querySelectorAll<HTMLElement>(
        "a[href], button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex='-1'])",
      ),
    ].filter((el) => el.offsetParent !== null);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !e.currentTarget.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !e.currentTarget.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  // A drag on the grabber or the heading moves the sheet; the moves and the release are heard on the window, so they keep
  // arriving when the finger leaves the heading.
  const onSheetDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!window.matchMedia("(max-width: 600px)").matches) return;
    if ((e.target as HTMLElement).closest(".dialog-x")) return;
    const dialog = ref.current;
    if (!dialog) return;
    const id = e.pointerId;
    const y0 = e.clientY;
    let last = { dy: 0, t: performance.now(), velocity: 0 };
    dialog.style.transition = "none";
    const move = (m: globalThis.PointerEvent) => {
      if (m.pointerId !== id) return;
      const dy = sheetOffset(m.clientY - y0);
      const now = performance.now();
      last = { dy, t: now, velocity: (dy - last.dy) / Math.max(now - last.t, 1) };
      dialog.style.transform = `translateY(${dy}px)`;
      dialog.style.setProperty(
        "--drag",
        String(1 - backdropLevel(dy, dialog.getBoundingClientRect().height || 1)),
      );
    };
    const end = (u: globalThis.PointerEvent) => {
      if (u.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      dialog.style.transition = "";
      // a finger that rested before lifting has no flick left in it
      const velocity = performance.now() - last.t > 80 ? 0 : last.velocity;
      const closes = releaseCloses(last.dy, velocity, dialog.getBoundingClientRect().height);
      dialog.style.transform = "";
      dialog.style.removeProperty("--drag");
      if (closes) onClose();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // A click on the backdrop lands on the dialog element itself; clicks on the panel land on its children.
  const onBackdrop = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target === e.currentTarget) onClose();
  };

  return (
    <dialog
      ref={ref}
      className={["dialog", tall && "tall", pinned && "wide"].filter(Boolean).join(" ")}
      aria-label={title}
      onCancel={onCancel}
      onClick={onBackdrop}
      onKeyDown={onKeyDown}
    >
      <div className="dialog-panel">
        <div className="dialog-handle" onPointerDown={onSheetDown}>
          <span className="dialog-grabber" aria-hidden="true" />
        </div>
        <div className={pinned ? "dialog-head pinned" : "dialog-head"} onPointerDown={onSheetDown}>
          <h2 className="dialog-title">{title}</h2>
          <button type="button" className="dialog-x" aria-label="Close" onClick={onClose}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M5 5l14 14M19 5L5 19" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <div className={pinned ? "dialog-body pinned" : "dialog-body"}>{children}</div>
      </div>
    </dialog>
  );
}
