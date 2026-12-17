import { useEffect, useState } from "react";
import { type ApprovalWait, approvalWords } from "@/lib/checkout/session";

export function useApprovalWait(approval?: ApprovalWait) {
  const [now, setNow] = useState(Date.now);
  const until = approval?.expiresAt;
  useEffect(() => {
    if (!until) return;
    setNow(Date.now());
    const timer = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= until) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [until]);
  if (approval && approval.expiresAt > now)
    return approvalWords(approval.kind, Math.ceil((approval.expiresAt - now) / 1000));
}
