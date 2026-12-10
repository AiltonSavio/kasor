import type { ReactNode } from "react";
import { awayFromHiddenPredictions } from "@/server/hiddenScreens";

export default function Layout({ children }: { children: ReactNode }) {
  awayFromHiddenPredictions();
  return children;
}
