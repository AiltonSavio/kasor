import type { ReactNode } from "react";
import { BackToCards } from "./BackToCards";
import { Floor } from "./Floor";

/** The top of a Card's own screen: the back arrow, and the slab (children) standing on the vault's grid floor. */
export function CardStage({ children }: { children: ReactNode }) {
  return (
    <div className="card-page-slab">
      <Floor />
      <BackToCards />
      {children}
    </div>
  );
}
