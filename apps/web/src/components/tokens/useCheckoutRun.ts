"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { CheckoutPorts } from "@/lib/checkoutRun/ports";
import { openCheckout } from "@/lib/checkoutRun/session";

export function useCheckoutRun(ports: CheckoutPorts) {
  const run = useMemo(() => openCheckout(ports), [ports]);
  return { run, state: useSyncExternalStore(run.subscribe, run.state, run.state) };
}
