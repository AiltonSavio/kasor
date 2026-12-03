import type { ReactNode } from "react";
import { BackToCards } from "./BackToCards";
import { Floor } from "./Floor";

export function CardStage({ children }: { children: ReactNode }) {
  return (
    <div className="card-page-slab">
      <Floor />
      <BackToCards />
      {children}
    </div>
  );
}
