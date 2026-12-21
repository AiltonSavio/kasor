import Link from "next/link";
import { Fragment } from "react";
import { formatPrice } from "@/lib/packs";
import { pouchPriceFor } from "@/lib/pouches";
import { PackFacts } from "../../PackFacts";
import { RowRip } from "../RowRip";
import type { LayoutProps } from "../TokenShelf";
import { choiceName, Pouch } from "./parts";

export function Compare(props: LayoutProps) {
  const {
    shelf: { shown, pack },
    seal,
    open,
    filters,
  } = props;
  const tiers = new Set<number>();
  const fan = shown
    .filter((item) => {
      const tier = pouchPriceFor(item.price);
      if (tiers.has(tier)) return false;
      tiers.add(tier);
      return true;
    })
    .slice(0, 3);
  return (
    <section className="layout-compare">
      <div className="compare-fan" aria-hidden="true">
        {fan.map((item) => (
          <Pouch key={item.code} item={item} seal={seal} />
        ))}
      </div>
      {filters}
      <div className="compare-head" aria-hidden="true">
        <span>Pack</span>
        <span>Price</span>
        <span>Top pull and sale</span>
      </div>
      {shown.map((item) => {
        const active = item === pack;
        return (
          <Fragment key={item.code}>
            <div className="compare-row" data-choice={item.code}>
              <Link
                className="compare-choice"
                aria-label={`See what's inside ${item.name} ${formatPrice(item.price)}`}
                prefetch={false}
                href={open(item.code)}
              >
                <Pouch item={item} seal={seal} active={active} small />
                <span>{choiceName(item, shown)}</span>
                <strong>{formatPrice(item.price)}</strong>
              </Link>
              <PackFacts pack={item} sellBack />
              <div className="compare-action">
                <RowRip item={item} props={props} />
              </div>
              <span aria-hidden="true" className="compare-arrow">
                ›
              </span>
            </div>
            {active && props.playTogether}
          </Fragment>
        );
      })}
    </section>
  );
}
