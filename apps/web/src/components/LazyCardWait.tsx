"use client";

import { type ComponentProps, lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import type { CardWait as Wait } from "./CardWait";

const Loaded = lazy(() => import("./CardWait").then((m) => ({ default: m.CardWait })));

/**
 * The wait over a Card's screen, its code loaded when a wait first shows (after a press, or on arriving from one).
 * Until it has loaded, a bare cover of the same layer stands in, so the screen under it never shows through.
 */
export function CardWait(props: ComponentProps<typeof Wait>) {
  const cover = createPortal(
    <div className={`card-wait running${props.arrival ? " arrival" : ""}`} aria-busy="true" />,
    document.body,
  );
  return (
    <Suspense fallback={cover}>
      <Loaded {...props} />
    </Suspense>
  );
}
