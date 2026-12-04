import type { Metadata } from "next";
import { PositionsScreen } from "@/components/PositionsScreen";
import { PRODUCT_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Your positions · ${PRODUCT_NAME}` };

export default function Page() {
  return <PositionsScreen />;
}
