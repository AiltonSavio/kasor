"use client";

import { useEffect } from "react";
import { captureReferral } from "@/lib/referral";

export function ReferralCapture() {
  useEffect(() => {
    if (captureReferral(window.location.search)) {
      const url = new URL(window.location.href);
      url.searchParams.delete("ref");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, []);
  return null;
}
