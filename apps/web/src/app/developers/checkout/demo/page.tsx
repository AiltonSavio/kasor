import type { Metadata } from "next";
import { CheckoutDemo } from "@/components/developers/CheckoutDemo";

export const metadata: Metadata = { title: "Demo Perps", robots: { index: false } };

export default function Page() {
  return <CheckoutDemo />;
}
