import type { Metadata } from "next";
import { Suspense } from "react";
import { CheckoutWindow } from "@/components/checkout/CheckoutWindow";

export const metadata: Metadata = { title: "Pack checkout", robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <CheckoutWindow />
    </Suspense>
  );
}
