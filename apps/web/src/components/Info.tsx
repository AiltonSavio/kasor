"use client";

import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { popoverPlacement } from "@/lib/popover";
import { usePresence } from "@/lib/usePresence";

/**
 * A small "i" button that opens a popover with the explanation, so a screen does not carry paragraphs. A disclosure: the
 * button says whether it is expanded and the text is always in the page (hidden until opened), so it stays reachable by
 * screen readers and by `aria-describedby`. Closes on Escape (focus back to the button), a tap outside, or the button again.
 */
export function Info({
  label,
  children,
  id,
}: {
  /** What it explains, for the button's name: "More about the Deadline". */
  label: string;
  children: ReactNode;
  /** The text's own id, for a field that points `aria-describedby` at it. */
  id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState({
    top: 0,
    left: 0,
    above: false,
    originX: 12,
  });
  const root = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const { present, closing } = usePresence(open, 120);
  const own = useId();
  const popId = id ?? own;

  useLayoutEffect(() => {
    const panel = pop.current;
    if (!present || !panel) return;
    // The browser's top layer escapes clipping and stacking contexts, including inside dialogs.
    panel.showPopover?.();
    return () => panel.hidePopover?.();
  }, [present]);

  useLayoutEffect(() => {
    const trigger = button.current;
    const panel = pop.current;
    if (!open || !trigger || !panel) return;
    const scope = trigger.closest("dialog, main") ?? document;
    const bar = scope.querySelector(".pinned-bar");
    const position = () => {
      setPlace(
        popoverPlacement(
          trigger.getBoundingClientRect(),
          // Layout size ignores the scale animation on entry.
          { width: panel.offsetWidth, height: panel.offsetHeight },
          { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight },
          bar?.getBoundingClientRect(),
        ),
      );
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(panel);
    if (bar) resize.observe(bar);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);

  return (
    <span className="info" ref={root}>
      <button
        type="button"
        ref={button}
        className="info-btn"
        aria-label={`More about ${label}`}
        aria-expanded={open}
        aria-controls={popId}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="8" cy="4.6" r="0.95" fill="currentColor" />
          <path d="M8 7.2v4.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <span
        id={popId}
        ref={pop}
        popover="manual"
        className={`info-pop${place.above ? " above" : ""}${closing ? " closing" : ""}`}
        style={{ left: place.left, top: place.top, "--ox": `${place.originX}px` } as CSSProperties}
        hidden={!present}
      >
        {children}
      </span>
    </span>
  );
}
