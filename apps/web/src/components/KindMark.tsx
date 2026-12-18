import type { ToastKind } from "@/lib/toasts";

/** The mark of a kind of message, so its colour is never the only sign of it. */
export function KindMark({ kind, size = 22 }: { kind: ToastKind; size?: number }) {
  return (
    <svg className="kind-mark" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {kind === "error" ? (
        <>
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <path d="M12 7v6" stroke="var(--ground)" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="12" cy="16.6" r="1.4" fill="var(--ground)" />
        </>
      ) : kind === "warning" ? (
        <>
          <path d="M12 2.8 22.4 21H1.6z" fill="currentColor" stroke="currentColor" strokeLinejoin="round" />
          <path d="M12 9.5v5" stroke="var(--ground)" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="12" cy="17.6" r="1.3" fill="var(--ground)" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="10" fill="currentColor" />
          <path
            d="M7.5 12.4l3 3 6-6.4"
            stroke="var(--ground)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </svg>
  );
}
