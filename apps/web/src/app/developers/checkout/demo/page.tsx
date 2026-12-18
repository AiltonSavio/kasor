import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CheckoutDemo } from "@/components/developers/CheckoutDemo";
import { NETWORK } from "@/lib/config";
import { networkHides } from "@/lib/hidden";
import { pageTitle } from "@/lib/linkPreview";
import { HOME } from "@/lib/routes";

export const metadata: Metadata = { title: pageTitle("Demo Perps"), robots: { index: false } };

export default function Page() {
  if (networkHides(NETWORK, "checkout")) redirect(HOME);
  return <CheckoutDemo />;
}
