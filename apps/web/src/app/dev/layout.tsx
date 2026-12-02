"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useStandsFor } from "@/components/useNav";
import { fixtureStandsFor } from "@/lib/devScreens";

/** DEV ONLY: every fixture screen tells the navigation which real screen it shows. */
export default function DevLayout({ children }: { children: ReactNode }) {
  useStandsFor(fixtureStandsFor(usePathname() ?? ""));
  return children;
}
