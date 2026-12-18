import type { Metadata } from "next";
import { CardsScreen } from "@/components/CardsScreen";
import { pageTitle } from "@/lib/linkPreview";

export const metadata: Metadata = { title: pageTitle("Your Cards") };

export default function Page() {
  return <CardsScreen />;
}
