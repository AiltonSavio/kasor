import type { Metadata } from "next";
import { MarketScreen } from "@/components/MarketScreen";
import { PRODUCT_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Prediction · ${PRODUCT_NAME}` };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ market: string }>;
  searchParams: Promise<{ side?: string }>;
}) {
  const [{ market }, { side }] = await Promise.all([params, searchParams]);
  return <MarketScreen address={market} side={side === "yes" || side === "no" ? side : undefined} />;
}
