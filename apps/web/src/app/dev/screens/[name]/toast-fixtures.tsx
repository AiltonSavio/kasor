"use client";

import { useEffect } from "react";
import { Button } from "@/components/Button";
import { Dialog } from "@/components/Dialog";
import { InPlace } from "@/components/InPlace";
import { SiteHeader } from "@/components/SiteHeader";
import { useToast } from "@/components/Toasts";
import "./toast-fixtures.css";

/** `toasts`: the three kinds stacked, over the three in-place looks. `toasts-sheet`: an error over an open sheet. */
export function ToastFixture({ sheet }: { sheet: boolean }) {
  const toast = useToast();
  useEffect(() => {
    toast({
      kind: "error",
      text: "The approval took too long and the transaction expired. Nothing was charged.",
      action: { label: "Try again", run: () => {} },
    });
    if (sheet) return;
    toast({
      kind: "warning",
      text: "Your balance or the swap quote changed.",
      action: { label: "Get a fresh quote", run: () => {} },
    });
    // Said again before its three seconds end, so a screenshot always finds it.
    const copied = () => toast({ kind: "plain", text: "Address copied" });
    copied();
    const again = setInterval(copied, 2000);
    return () => clearInterval(again);
  }, [toast, sheet]);
  return (
    <div className="page">
      <SiteHeader />
      <main className="toast-fixture">
        <InPlace because="field">Enter a valid Solana wallet address.</InPlace>
        <InPlace because="screen">{"Your tokens can't be read right now."}</InPlace>
        <Button variant="secondary">Try again</Button>
        <InPlace because="screen" kind="warning">
          Your payment went through. Your Pack is still opening.
        </InPlace>
        <InPlace because="disabled">This Card is worth too little to borrow against.</InPlace>
        <Button variant="primary" disabled>
          Borrow
        </Button>
      </main>
      <Dialog open={sheet} title="Sell this Card?" onClose={() => {}}>
        <div className="sale-confirm">
          <p>You get $51.00 in USDC.</p>
          <Button variant="primary">Sell for $51.00</Button>
        </div>
      </Dialog>
    </div>
  );
}
