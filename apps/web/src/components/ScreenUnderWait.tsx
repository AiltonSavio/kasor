import type { ReactNode } from "react";

/** The screen under a wait, drawn as it stood so the wait fades in over it, and out of reach while the wait is up. */
export function ScreenUnderWait({ wait, children }: { wait: ReactNode; children: ReactNode }) {
  return (
    <>
      {wait}
      <div className="screen-under-wait" inert={wait !== null}>
        {children}
      </div>
    </>
  );
}
