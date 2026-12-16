"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import type { CheckoutPorts } from "@/lib/checkoutRun/ports";
import { openCheckout } from "@/lib/checkoutRun/session";

export function useCheckoutRun(ports: CheckoutPorts) {
  // Restoring a wallet replaces the ports during the same visit to a sold Card.
  const [visit] = useState(() => ({}));
  const run = useMemo(() => openCheckout(ports, visit), [ports, visit]);
  const state = useSyncExternalStore(run.subscribe, run.state, run.state);
  return { run: { card: run.card, shelf: run.shelf }, state };
}
