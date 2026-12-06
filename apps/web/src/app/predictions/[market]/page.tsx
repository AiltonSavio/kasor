import type { Metadata } from "next";
import { MarketScreen } from "@/components/MarketScreen";
import { PRODUCT_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Prediction · ${PRODUCT_NAME}` };

/** A World preview market's address holds a colon, which the address bar writes as %3A. */
const decoded = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<{ side?: string }>;
}) {
  const [{ market }, { side }] = await Promise.all([params, searchParams]);
  return <MarketScreen address={decoded(market)} side={side === "yes" || side === "no" ? side : undefined} />;
}
