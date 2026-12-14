"use client";

import { useState } from "react";
import { formatPrice } from "@/lib/packs";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

/** How many of these Packs cost each price; `undefined` counts them all. */
export function priceCounts(packs: readonly { price: number }[], prices: readonly number[]) {
  return new Map<number | undefined, number>([
    [undefined, packs.length],
    ...prices.map((p) => [p, packs.filter((k) => k.price === p).length] as const),
  ]);
}

/**
 * A button beside the Pack chips that opens a sheet of prices. A chosen price shows only as the button's dot, so the
 * chips never move. `packs` are the Packs the chips leave, counted per price; a price with none is offered disabled.
 */
export function PriceFilter({
  prices,
  value,
  packs,
  onChange,
}: {
  prices: readonly number[];
  value?: number;
  packs: readonly { price: number }[];
  onChange: (price?: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const counts = priceCounts(packs, prices);
  return (
    <>
      <Button
        size="chip"
        className="price-filter-open"
        aria-label={value === undefined ? "Filter by price" : `Filter by price, ${formatPrice(value)} chosen`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="10" cy="17" r="2" />
        </svg>
        {value === undefined ? null : <span className="price-filter-dot" aria-hidden="true" />}
      </Button>
      <Dialog open={open} title="Price" onClose={() => setOpen(false)}>
        <div className="price-filter-list">
          {[undefined, ...prices].map((price) => {
            const count = counts.get(price) ?? 0;
            return (
              <Button
                key={price ?? "any"}
                className="price-filter-row"
                selected={value === price}
                disabled={count === 0 && value !== price}
                onClick={() => {
                  onChange(price);
                  setOpen(false);
                }}
              >
                <span>{price === undefined ? "Any price" : formatPrice(price)}</span>
                <span className="price-filter-count">
                  {count} {count === 1 ? "Pack" : "Packs"}
                </span>
              </Button>
            );
          })}
        </div>
      </Dialog>
    </>
  );
}
