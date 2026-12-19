import type { Metadata } from "next";
import type { ReactNode } from "react";
import { pageTitle } from "@/lib/linkPreview";

export const metadata: Metadata = {
  title: pageTitle("Your communities"),
  description: "Set up a token community, edit its Pack page and track sales and earnings.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
