"use client";

import { useEffect } from "react";

export function FixtureReady() {
  useEffect(() => {
    document.documentElement.dataset.previewReady = "1";
    return () => {
      delete document.documentElement.dataset.previewReady;
    };
  }, []);
  return null;
}
