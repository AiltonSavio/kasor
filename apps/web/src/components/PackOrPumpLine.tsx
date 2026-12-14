"use client";

import { CoinGeckoLink } from "@/components/tokens/CoinGeckoLink";
import { trendingCoinsRead } from "@/lib/data/coinRange";
import { usePackOrPump } from "@/lib/data/packOrPump";
import { dayOf, packLine } from "@/lib/packOrPump";
import type { Pack } from "@/lib/packs";
import { preloadScreen } from "@/lib/preload";
import { packOrPumpPath } from "@/lib/routes";
import { IntentLink } from "./IntentLink";
import { usePreload } from "./usePreload";

/** The quiet row on a pack's screen that opens Pack or Pump: its screen and its coins are preloaded like a market's. */
export function PackOrPumpLine({ pack }: { pack: Pack }) {
  const view = usePackOrPump();
  const line = packLine(view, pack);
  const preload = usePreload((client, screens) => {
    preloadScreen(screens, packOrPumpPath(pack.code));
    void client.prefetchQuery(trendingCoinsRead());
  });
  return (
    <div className="pop-line-row">
      <IntentLink href={packOrPumpPath(pack.code)} className="pop-line" {...preload}>
        <span className="pop-line-mark" aria-hidden="true">
          <span className="pop-line-pack" />
          <span className="pop-line-coins" />
        </span>
        <span className="pop-line-text">
          {line ?? `$${pack.price} in this pack, or in new coins? See what each did`}
          {line && view?.state === "stale" ? (
            <span className="pop-line-credit">As of {dayOf(view.computedAtSec)}</span>
          ) : null}
        </span>
        <svg
          className="pop-line-arrow"
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      </IntentLink>
      {line ? <CoinGeckoLink /> : null}
    </div>
  );
}
