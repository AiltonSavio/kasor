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
import { DialogOpen } from "./DialogOpen";

export function Dialog({
  open,
  title,
  hideCloseIcon,
  onClose,
  tall,
  pinned,
  children,
}: {
  open: boolean;
  title: string;
  hideCloseIcon?: boolean;
  onClose: () => void;
  tall?: boolean;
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
    e.preventDefault();
    onClose();
  };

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
          {!hideCloseIcon && (
            <button type="button" className="dialog-x" aria-label="Close" onClick={onClose}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M5 5l14 14M19 5L5 19"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
          )}
        </div>
        <div className={pinned ? "dialog-body pinned" : "dialog-body"}>
          <DialogOpen.Provider value={open}>{children}</DialogOpen.Provider>
        </div>
      </div>
    </dialog>
  );
}
