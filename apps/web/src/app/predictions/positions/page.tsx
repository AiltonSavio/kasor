import type { Metadata } from "next";
import { PredictionsScreen } from "@/components/PredictionsScreen";
import { PRODUCT_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Your positions · ${PRODUCT_NAME}` };

export default function Page() {
  return <PredictionsScreen view="positions" />;
}
