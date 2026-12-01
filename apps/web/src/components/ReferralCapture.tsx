"use client";

import { useEffect } from "react";
import { captureReferral } from "@/lib/referral";

/**
 * On every page: keeps a `?ref=` code from the address (ticket 43) and takes it out of the address, so a link the Player copies
 * does not carry someone else's code.
 */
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
