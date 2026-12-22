import type { ReactNode } from "react";
import { accentFor, formatPrice, type Pack } from "@/lib/packs";
import { pouchPriceFor } from "@/lib/pouches";
import { PackArt } from "../../PackArt";
import { PackFacts } from "../../PackFacts";
import { WhatsInside } from "../../WhatsInside";
import type { ShelfProps } from "../TokenShelf";

export function PackOffer({ pack, rip }: { pack: Pack; rip: ReactNode }) {
  return (
    <>
      <PackFacts pack={pack} sellBack />
      {rip}
    </>
  );
}

export function Pouch({
  item,
  seal,
  active = false,
  small = false,
}: {
  item: Pack;
  seal: ShelfProps["seal"];
  active?: boolean;
  small?: boolean;
}) {
  return (
    <div
      data-tier={pouchPriceFor(item.price)}
      className={active ? "layout-art community-face pack-lift" : "layout-art pack-lift"}
    >
      <PackArt
        pack={item}
        {...seal}
        accent={accentFor(item.price)}
        priority={active ? "high" : "low"}
        sizes={small ? "56px" : "(max-width:800px) 42vw, 190px"}
      />
    </div>
  );
}

// Use the short franchise name unless two Packs at the same price would look identical.
export function choiceName(item: Pack, shown: Pack[]) {
  return shown.some(
    (other) => other !== item && other.category.label === item.category.label && other.price === item.price,
  )
    ? item.name
    : item.category.label;
}

export function SelectedOdds({ pack, shown }: { pack: Pack; shown: Pack[] }) {
  return (
    <section className="selected-odds">
      <WhatsInside
        pack={pack}
        title={
          <h3 aria-live="polite">
            <span className="visually-hidden">Odds and value</span> · {choiceName(pack, shown)}{" "}
            {formatPrice(pack.price)}
          </h3>
        }
      />
    </section>
  );
}
