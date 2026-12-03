"use client";

import { useEffect } from "react";

export function ServiceWorker() {
  useEffect(() => {
    navigator.serviceWorker?.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
      // A browser that refuses the worker (private mode, an insecure origin) still runs the app; only installing is lost.
    });
  }, []);
  return null;
}
