"use client";

import { type ComponentProps, lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import type { CardWait as Wait } from "./CardWait";

let loaded = false;
const Loaded = lazy(() =>
  import("./CardWait").then((m) => {
    loaded = true;
    return { default: m.CardWait };
  }),
);

/**
 * The wait over a Card's screen, its code loaded when a wait first shows (after a press, or on arriving from one).
 * Until it has loaded, a bare cover of the same layer stands in, so the screen under it never shows through; the wait
 * then replaces the cover without fading in a second time.
 */
export function CardWait(props: ComponentProps<typeof Wait>) {
  const [covered] = useState(() => !loaded);
  const cover = createPortal(
    <div
      className={`card-wait card-wait-cover running${props.arrival ? " arrival" : ""}`}
      aria-busy="true"
    />,
    document.body,
  );
  return (
    <Suspense fallback={cover}>
      <Loaded {...props} atOnce={covered || props.atOnce} />
    </Suspense>
  );
}
