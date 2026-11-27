import type { Metadata } from "next";
import { CardsScreen } from "@/components/CardsScreen";
import { PRODUCT_NAME } from "@/lib/brand";

export const metadata: Metadata = { title: `Your Cards · ${PRODUCT_NAME}` };

export default function Page() {
  return <CardsScreen />;
}
