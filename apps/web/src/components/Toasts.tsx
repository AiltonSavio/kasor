"use client";

import {
  createContext,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  leaveToast,
  pushToast,
  removeToast,
  SWIPE_DISMISS_PX,
  TOAST_EXIT_MS,
  TOAST_MS,
  type Toast,
} from "@/lib/toasts";

const ToastContext = createContext<(text: string) => void>(() => undefined);

/** A short confirmation ("Address copied") that rises from the bottom, stays three seconds and can be swiped down. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((l) => leaveToast(l, id));
    setTimeout(() => setToasts((l) => removeToast(l, id)), TOAST_EXIT_MS);
  }, []);

  const show = useCallback(
    (text: string) => {
      const id = next.current++;
      setToasts((l) => pushToast(l, id, text));
      setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const value = useMemo(() => show, [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const start = useRef<number | undefined>(undefined);
  const el = useRef<HTMLDivElement>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    start.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current === undefined || !el.current) return;
    el.current.style.transform = `translateY(${Math.max(0, e.clientY - start.current)}px)`;
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current === undefined) return;
    const dy = e.clientY - start.current;
    start.current = undefined;
    if (el.current) el.current.style.transform = "";
    if (dy >= SWIPE_DISMISS_PX) onDismiss();
  };
  return (
    <div
      ref={el}
      className={toast.leaving ? "toast leaving" : "toast"}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      {toast.text}
    </div>
  );
}
