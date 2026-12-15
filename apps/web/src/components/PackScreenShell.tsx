"use client";

import { type ReactNode, useState } from "react";
import { IntentLink } from "./IntentLink";
import { useStageRoom } from "./useStageRoom";

/**
 * The frame of one Pack's screen on a token's page: the back arrow's row, then the centred column whose stage is sized
 * to the room above the pinned Rip bar. Its skeleton uses the same frame with no `back`, so nothing moves when the
 * Pack arrives.
 */
export function PackScreenShell({
  back,
  mark,
  children,
}: {
  back?: string;
  /** Whose Pack this is, beside the back arrow: shown on a phone, where the token bar is put away. */
  mark?: ReactNode;
  children: ReactNode;
}) {
  const [screen, setScreen] = useState<HTMLDivElement | null>(null);
  useStageRoom(screen, "pack");
  return (
    <div className="mint-pack" ref={setScreen}>
      <div className="pack-page-bar">
        {back ? (
          <IntentLink href={back} className="back-arrow" aria-label="Back to Packs">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </IntentLink>
        ) : (
          <span className="back-arrow" aria-hidden="true" />
        )}
        {mark ? <span className="pack-page-mark">{mark}</span> : null}
      </div>
      <div className="pack-page-main">{children}</div>
    </div>
  );
}
