"use client";

import { type ReactNode, useState } from "react";
import { ALL, chipsFor, filterPacks, indexAfterChip } from "@/lib/packFilter";
import type { Pack } from "@/lib/packs";
import type { tokenSeal } from "@/lib/tokenMedallion";
import type { Layout } from "@/lib/tokenPack/community";
import { packPrices } from "@/lib/tokenPack/view";
import { PackChips } from "../PackChips";
import { PackFilterEmpty } from "../PackFilterEmpty";
import { PriceFilter } from "../PriceFilter";
import { Compare } from "./layouts/Compare";
import { DefaultLayout } from "./layouts/Default";
import { Gallery } from "./layouts/Gallery";
import { Showcase } from "./layouts/Showcase";
import type { useTokenCheckout } from "./useTokenCheckout";

export function useShelf(packs: Pack[], selected?: string, details = false) {
  const [chip, setChip] = useState(ALL.id);
  const [price, setPrice] = useState<number>();
  const prices = packPrices(packs);
  const inChip = filterPacks(packs, chip);
  const filtered = inChip.filter((p) => !price || p.price === price);
  const shown = details ? packs.filter((p) => p.code === selected) : filtered;
  const index = indexAfterChip(selected, shown);
  const pack = shown[index];
  return { packs, chip, setChip, price, setPrice, prices, inChip, shown, index, pack };
}

export type ShelfProps = {
  layout: Layout;
  /** A payment of this wallet stops a Rip for this Pack. */
  blocked?: (code: string) => boolean;
  missingChoice?: boolean;
  busy?: boolean;
  header?: ReactNode;
  /** The payment block, drawn under `header` when the layout draws the header itself. */
  recovery?: ReactNode;
  actionFor?: ReturnType<typeof useTokenCheckout>["actionFor"];
  selectNow?: (code: string) => boolean;
  shelf: ReturnType<typeof useShelf>;
  choose: (code?: string) => void;
  seal: ReturnType<typeof tokenSeal>;
  open: (code: string) => string;
  rip: ReactNode;
  playTogether?: ReactNode;
  gamesMint?: string;
  onOpen: (code: string) => void;
};

export function TokenShelf(props: ShelfProps) {
  const { shelf, choose, seal, layout } = props;
  const { packs, chip, setChip, price, setPrice, prices, inChip, pack } = shelf;
  const View = { Default: DefaultLayout, Gallery, Compare, Showcase }[layout];
  const filters = (
    <div className="tk-filters">
      <PackChips
        chips={chipsFor(packs, chip)}
        chosen={chip}
        onChoose={(id) => {
          setChip(id);
          if (layout !== "Gallery" || !props.missingChoice) choose();
        }}
      />
      <PriceFilter
        prices={prices}
        value={price}
        packs={inChip}
        onChange={(value) => {
          setPrice(value);
          if (layout !== "Gallery" || !props.missingChoice) choose();
        }}
      />
    </div>
  );
  return pack ? (
    <View {...props} filters={filters} />
  ) : (
    <>
      {props.header}
      {props.recovery}
      {filters}
      <PackFilterEmpty
        catalogue={packs}
        chip={chip}
        price={price}
        {...seal}
        onFilter={(to) => {
          setChip(to.chip);
          setPrice(to.price);
          choose(to.pack?.code);
        }}
      />
    </>
  );
}

export type LayoutProps = ShelfProps & { filters: ReactNode };
