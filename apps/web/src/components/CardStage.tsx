import type { ReactNode } from "react";
import { BackToCards } from "./BackToCards";
import { Treasury } from "./Treasury";

/** A Card on its own screen: in the treasury, with the way back to Your Cards. */
export function CardStage({ children }: { children: ReactNode }) {
  return (
    <Treasury className="card-page-slab">
      <BackToCards />
      {children}
    </Treasury>
  );
}
