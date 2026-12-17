import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PRODUCT_NAME } from "@/lib/brand";

export const metadata: Metadata = {
  title: `Your communities · ${PRODUCT_NAME}`,
  description: "Set up a token community, edit its Pack page and track sales and earnings.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
