import { useEffect, useState } from "react";

/** A flag that lowers itself two seconds after it was last raised: a copy button's "Copied". */
export function useBriefly() {
  const [raisedAt, setRaisedAt] = useState<number>();
  useEffect(() => {
    if (raisedAt === undefined) return;
    const timer = setTimeout(() => setRaisedAt(undefined), 2000);
    return () => clearTimeout(timer);
  }, [raisedAt]);
  return [raisedAt !== undefined, (on: boolean) => setRaisedAt(on ? performance.now() : undefined)] as const;
}
