"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { fixtureNetwork, fixtureStandsFor } from "@/app/dev/devScreens";
import { useStandsFor } from "@/components/useNav";

export default function DevLayout({ children }: { children: ReactNode }) {
  const path = usePathname() ?? "";
  useStandsFor(fixtureStandsFor(path), fixtureNetwork(path));
  return children;
}
