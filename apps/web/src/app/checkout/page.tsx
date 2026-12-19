import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CheckoutWindow } from "@/components/checkout/CheckoutWindow";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { pageTitle } from "@/lib/linkPreview";
import { HOME } from "@/lib/routes";

export const metadata: Metadata = { title: pageTitle("Pack checkout"), robots: { index: false } };

export default function Page() {
  if (networkHides(NETWORK, "checkout")) redirect(HOME);
  return (
    <Suspense fallback={null}>
      <CheckoutWindow />
    </Suspense>
  );
}
