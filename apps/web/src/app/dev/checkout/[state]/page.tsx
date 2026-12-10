"use client";

import { notFound } from "next/navigation";
import { use } from "react";
import { CheckoutView } from "@/components/checkout/CheckoutView";
import { CHECKOUT_FIXTURES } from "../fixtures";

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const fixture = CHECKOUT_FIXTURES[use(params).state];
  if (!fixture) notFound();
  return <CheckoutView app={fixture.app} screen={fixture.screen} network="devnet" />;
}
