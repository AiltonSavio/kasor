import { useEffect, useState } from "react";

/** A devnet window can outlast the browser's maximum timeout. Recheck on return from a hidden tab. */
export function useBuybackExpiry(endsAt: Date | undefined) {
  const end = endsAt ? Math.floor(endsAt.getTime() / 1000) * 1000 : undefined;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (end === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      if (time < end) timer = setTimeout(check, Math.min(end - time, 2_000_000_000));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [end]);
  const expired = end !== undefined && now >= end;

  return { end, expired };
}
