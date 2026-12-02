"use client";

import { useEffect } from "react";

/**
 * Marks the page once React has hydrated it: `ui-baseline` waits for `html[data-preview-ready]`. The screen's markup is all
 * drawn on the server, so without it the screenshot can be taken before hydration, and hiding the inputs' caret then
 * leaves React an attribute it did not render (a hydration warning).
 */
export function FixtureReady() {
  useEffect(() => {
    document.documentElement.dataset.previewReady = "1";
    return () => {
      delete document.documentElement.dataset.previewReady;
    };
  }, []);
  return null;
}
