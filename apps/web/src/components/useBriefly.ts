import { useEffect, useState } from "react";

/** A flag that lowers itself `ms` after it is raised: a copy button's "Copied". */
export function useBriefly(ms = 2000) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(timer);
  }, [on, ms]);
  return [on, setOn] as const;
}
