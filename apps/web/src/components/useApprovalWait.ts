import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type ApprovalWait, approvalWords } from "@/lib/checkout/session";

/** Compare the Card's Buyback Window with server time. Only elapsed time comes from the phone. */
export function useApprovalWait(
  approval: ApprovalWait | undefined,
  refresh: () => unknown,
  windowEnd?: number,
) {
  const seconds = approval?.seconds;
  const duration =
    approval?.kind === "sale" && windowEnd !== undefined && Number.isFinite(windowEnd)
      ? Math.min(approval.seconds, Math.max(0, Math.ceil((windowEnd - approval.asOf) / 1000)))
      : seconds;
  const deadline = useRef<number>(Infinity);
  const [left, setLeft] = useState(duration);
  const reread = useEffectEvent(() => void Promise.resolve(refresh()).catch(() => undefined));
  useEffect(() => {
    if (duration === undefined) {
      deadline.current = Infinity;
      setLeft(undefined);
      return;
    }
    // Polling can shorten an open countdown, but cannot restart it on each response.
    const now = performance.now();
    const end = Math.min(deadline.current, now + duration * 1000);
    deadline.current = end;
    setLeft(Math.max(0, Math.ceil((end - now) / 1000)));
    if (!duration) return;
    const timer = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((end - performance.now()) / 1000));
      setLeft(remaining);
      if (!remaining) {
        deadline.current = Infinity;
        clearInterval(timer);
        reread();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [duration]);
  if (approval && duration && left !== 0)
    return approvalWords(approval.kind, Math.min(duration, left ?? duration));
}
