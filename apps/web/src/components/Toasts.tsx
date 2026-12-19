"use client";

import {
  createContext,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  dueAt,
  KINDS,
  leaveToast,
  pauseToast,
  pushToast,
  removeToast,
  resumeToast,
  SWIPE_DISMISS_PX,
  shownAs,
  TOAST_EXIT_MS,
  type Toast,
  type ToastAction,
  type ToastAsk,
  type ToastKind,
} from "@/lib/toasts";
import { Button } from "./Button";
import { DialogOpen } from "./DialogOpen";
import { KindMark } from "./KindMark";

type ToastCalls = {
  show: (ask: ToastAsk) => void;
  /** Shows words a component holds; the answer lets them go. Two holders of the same words share one toast. */
  hold: (ask: ToastAsk) => () => void;
};

const ToastContext = createContext<ToastCalls>({ show: () => undefined, hold: () => () => undefined });

/** The one way a component says something happened: the kind, the words and at most one action. */
export const useToast = () => useContext(ToastContext).show;

/**
 * Says `words` as a toast for as long as the component holds them: shown when they appear, replaced when they
 * change, taken away when they clear, the component goes or the dialog around it closes.
 */
export function useToastOf(
  words: string | undefined | null | false,
  kind: Exclude<ToastKind, "plain"> = "error",
  action?: ToastAction,
) {
  const { hold } = useContext(ToastContext);
  const said = useContext(DialogOpen) && words;
  // The newest `run` is the one pressed; only a new label is a new toast.
  const run = useRef(action?.run);
  run.current = action?.run;
  const label = action?.label;
  useEffect(() => {
    if (said)
      return hold({
        kind,
        text: said,
        held: true,
        action: label === undefined ? undefined : { label, run: () => run.current?.() },
      });
  }, [said, kind, label, hold]);
}

/** `useToastOf` for a branch of a screen: says `words` while this is rendered, and draws nothing. */
export function ToastOf({
  words,
  kind,
  action,
}: {
  words: string | undefined | null | false;
  kind?: Exclude<ToastKind, "plain">;
  action?: ToastAction;
}) {
  useToastOf(words, kind, action);
  return null;
}

/** The bar a toast sits under: the site's header, or the header of the window an app opens. */
const HEADER = ".site-header, .checkout-head";

/** The modal dialog on top makes everything outside it inert, so the toasts go inside it. */
function topModal(): Element | undefined {
  return [...document.querySelectorAll("dialog[open]")]
    .filter((dialog) => {
      // A browser without :modal throws on it, and has no inert page to stay clear of.
      try {
        return dialog.matches(":modal");
      } catch {
        return false;
      }
    })
    .at(-1);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const list = useRef<Toast[]>([]);
  const nextId = useRef(1);
  const holders = useRef(new Map<number, number>());
  const change = useCallback((to: (list: Toast[]) => Toast[]) => {
    list.current = to(list.current);
    setToasts(list.current);
  }, []);

  // The exit timers go with the provider. Its holders let go after it does, so an exit asked for then never starts.
  const exits = useRef(new Set<ReturnType<typeof setTimeout>>());
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      for (const timer of exits.current) clearTimeout(timer);
      exits.current.clear();
    };
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      holders.current.delete(id);
      const toast = list.current.find((t) => t.id === id);
      if (gone.current || !toast || toast.leaving) return;
      change((l) => leaveToast(l, id));
      const timer = setTimeout(() => {
        exits.current.delete(timer);
        change((l) => removeToast(l, id));
      }, TOAST_EXIT_MS);
      exits.current.add(timer);
    },
    [change],
  );

  const show = useCallback(
    (ask: ToastAsk) => change((l) => pushToast(l, { ...ask, id: nextId.current++ }, Date.now())),
    [change],
  );

  const hold = useCallback(
    (ask: ToastAsk) => {
      show(ask);
      const id = shownAs(list.current, ask)?.id;
      if (id === undefined) return () => undefined;
      holders.current.set(id, (holders.current.get(id) ?? 0) + 1);
      return () => {
        const left = (holders.current.get(id) ?? 0) - 1;
        if (left > 0) holders.current.set(id, left);
        else if (left === 0) dismiss(id);
      };
    },
    [show, dismiss],
  );

  const due = Math.min(...toasts.filter((t) => !t.leaving).map((t) => dueAt(t) ?? Number.POSITIVE_INFINITY));
  useEffect(() => {
    if (!Number.isFinite(due)) return;
    const timer = setTimeout(
      () => {
        for (const t of list.current)
          if (!t.leaving && (dueAt(t) ?? Number.POSITIVE_INFINITY) <= due) dismiss(t.id);
      },
      Math.max(0, due - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [due, dismiss]);

  // One region for the page's life, moved (never rebuilt) to wherever it can be seen and pressed.
  const [region, setRegion] = useState<HTMLDivElement>();
  useEffect(() => {
    const el = document.createElement("div");
    el.className = "toasts";
    el.setAttribute("popover", "manual");
    setRegion(el);
    return () => el.remove();
  }, []);

  const any = toasts.length > 0;
  useEffect(() => {
    if (!region || !any) return;
    // Just under the header while any of it shows, and at the top of the window once it has scrolled away.
    const under = () => {
      const header = document.querySelector(HEADER)?.getBoundingClientRect();
      region.style.setProperty("--toasts-under", `${Math.max(0, Math.round(header?.bottom ?? 0))}px`);
    };
    const place = () => {
      const host = topModal() ?? document.body;
      if (region.parentElement !== host) host.appendChild(region);
      if (region.showPopover && !region.matches(":popover-open")) region.showPopover();
      under();
    };
    place();
    const moved = { capture: true, passive: true };
    window.addEventListener("scroll", under, moved);
    window.addEventListener("resize", under, moved);
    const watch = new MutationObserver(place);
    watch.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    return () => {
      watch.disconnect();
      window.removeEventListener("scroll", under, moved);
      window.removeEventListener("resize", under, moved);
      region.remove();
    };
  }, [region, any]);

  useEffect(() => {
    if (!any) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // A plain toast goes by itself in three seconds, and must not take Escape from an open sheet.
      const newest = list.current.filter((t) => !t.leaving && t.kind !== "plain").at(-1);
      if (!newest) return;
      e.preventDefault();
      e.stopPropagation();
      dismiss(newest.id);
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [any, dismiss]);

  const calls = useMemo(() => ({ show, hold }), [show, hold]);
  return (
    <ToastContext.Provider value={calls}>
      {children}
      {region
        ? createPortal(
            toasts
              .slice()
              .reverse()
              .map((t) => (
                <ToastView
                  key={t.id}
                  toast={t}
                  onDismiss={() => dismiss(t.id)}
                  onPause={() => change((l) => pauseToast(l, t.id, Date.now()))}
                  onResume={() => change((l) => resumeToast(l, t.id, Date.now()))}
                />
              )),
            region,
          )
        : null}
    </ToastContext.Provider>
  );
}

function ToastView({
  toast,
  onDismiss,
  onPause,
  onResume,
}: {
  toast: Toast;
  onDismiss: () => void;
  onPause: () => void;
  onResume: () => void;
}) {
  const el = useRef<HTMLDivElement>(null);

  /** The clock is held while the pointer is over the toast or the focus is inside it, whichever ends last. */
  const holding = useRef({ pointer: false, focus: false });
  const hold = (by: "pointer" | "focus", on: boolean) => {
    const was = holding.current.pointer || holding.current.focus;
    holding.current[by] = on;
    const is = holding.current.pointer || holding.current.focus;
    if (is && !was) onPause();
    if (was && !is) onResume();
  };
  const blur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget)) hold("focus", false);
  };

  /** A swipe takes the toast away upward or sideways, whichever way the finger mostly went. */
  const start = useRef<{ x: number; y: number } | undefined>(undefined);
  const offset = (e: PointerEvent<HTMLDivElement>) => {
    const dx = e.clientX - (start.current?.x ?? e.clientX);
    const dy = Math.min(0, e.clientY - (start.current?.y ?? e.clientY));
    return Math.abs(dx) > -dy ? { dx, dy: 0 } : { dx: 0, dy };
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    start.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current || !el.current) return;
    const { dx, dy } = offset(e);
    el.current.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const { dx, dy } = offset(e);
    start.current = undefined;
    if (el.current) el.current.style.transform = "";
    if (Math.abs(dx) >= SWIPE_DISMISS_PX || -dy >= SWIPE_DISMISS_PX) onDismiss();
  };

  const { role, said } = KINDS[toast.kind];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the swipe and the held clock are extras; Dismiss and Escape are the ways out
    <div
      ref={el}
      className={["toast", toast.kind, toast.leaving && "leaving"].filter(Boolean).join(" ")}
      role={role}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onPointerEnter={() => hold("pointer", true)}
      onPointerLeave={() => hold("pointer", false)}
      onFocus={() => hold("focus", true)}
      onBlur={blur}
    >
      <KindMark kind={toast.kind} />
      <div className="toast-words">
        <p>
          {said ? <span className="visually-hidden">{said} </span> : null}
          {toast.text}
        </p>
        {toast.action ? (
          <Button
            variant="quiet"
            size="text"
            className="toast-action"
            onClick={() => {
              toast.action?.run();
              onDismiss();
            }}
          >
            {toast.action.label}
          </Button>
        ) : null}
      </div>
      {toast.kind === "plain" ? null : (
        <button type="button" className="toast-x" aria-label="Dismiss" onClick={onDismiss}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 5l14 14M19 5L5 19" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </div>
  );
}
