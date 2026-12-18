import type { Metadata } from "next";
import type { ReactNode } from "react";
import { pageTitle } from "@/lib/linkPreview";

export const metadata: Metadata = { title: pageTitle("Design your token's page") };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
