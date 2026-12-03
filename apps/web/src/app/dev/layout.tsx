"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useStandsFor } from "@/components/useNav";
import { fixtureNetwork, fixtureStandsFor } from "@/lib/devScreens";

export default function DevLayout({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "";
  useStandsFor(fixtureStandsFor(path), fixtureNetwork(path));
  return children;
}
