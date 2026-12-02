"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useStandsFor } from "@/components/useNav";
import { fixtureNetwork, fixtureStandsFor } from "@/lib/devScreens";

/** DEV ONLY: every fixture screen tells the navigation which real screen it shows, and on which network. */
export default function DevLayout({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "";
  useStandsFor(fixtureStandsFor(path), fixtureNetwork(path));
  return children;
}
