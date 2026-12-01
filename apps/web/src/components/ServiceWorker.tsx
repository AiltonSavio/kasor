"use client";

import { useEffect } from "react";

/**
 * Registers `public/sw.js` (ticket 105), which makes Kasor installable and shows its offline page when the network is
 * down. `updateViaCache: "none"` and the worker's no-store header (next.config.ts) let each open find a new worker.
 */
export function ServiceWorker() {
  useEffect(() => {
    navigator.serviceWorker?.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
      // A browser that refuses the worker (private mode, an insecure origin) still runs the app; only installing is lost.
    });
  }, []);
  return null;
}
