import type { Metadata } from "next";
import { CardsScreen } from "@/components/CardsScreen";

export const metadata: Metadata = { title: "Your Cards · Card Margin" };

export default function Page() {
  return <CardsScreen />;
}
