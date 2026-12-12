"use client";

import { notFound } from "next/navigation";
import { use } from "react";
import { TokenCheckoutView } from "@/components/tokens/TokenCheckoutView";
import { TOKEN_CHECKOUT_FIXTURES } from "../fixtures";

export default function Page({ params }: { params: Promise<{ state: string }> }) {
  const fixture = TOKEN_CHECKOUT_FIXTURES[use(params).state];
  if (!fixture) notFound();
  return <TokenCheckoutView {...fixture} />;
}
