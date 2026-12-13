import { useEffect, useState } from "react";

/** How long a tab waits for another to let go of a checkout before it takes that one as held elsewhere. */
const ASK_MS = 1000;

/**
 * Whether another tab of this browser holds checkout `id` (`undefined` while asking). This tab holds it for as long as
 * it shows it, so a duplicated tab, which copies the address, lets go of it and opens its own.
 */
export function useHeldElsewhere(id: string | undefined): boolean | undefined {
  const [answer, setAnswer] = useState<{ id: string; elsewhere: boolean }>();
  useEffect(() => {
    if (!id) return;
    if (!navigator.locks) {
      setAnswer({ id, elsewhere: false });
      return;
    }
    let letGo = () => {};
    const shown = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    // Waits a moment rather than asking once: a reload or a remount lets go of the lock a little after it asks again.
    navigator.locks
      .request(`kasor:checkout:${id}`, { signal: AbortSignal.timeout(ASK_MS) }, () => {
        setAnswer({ id, elsewhere: false });
        return shown;
      })
      .catch(() => setAnswer({ id, elsewhere: true }));
    return letGo;
  }, [id]);
  return id && answer?.id === id ? answer.elsewhere : undefined;
}
