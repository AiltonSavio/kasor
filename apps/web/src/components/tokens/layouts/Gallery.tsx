import Link from "next/link";
import { formatPrice } from "@/lib/packs";
import { Button } from "../../Button";
import { PackFacts } from "../../PackFacts";
import { RowRip } from "../RowRip";
import type { LayoutProps } from "../TokenShelf";
import { choiceName, PackOffer, Pouch, SelectedOdds } from "./parts";

export function Gallery(props: LayoutProps) {
  const {
    shelf: { shown, pack },
    seal,
    choose,
    open,
    filters,
    header,
    rip,
  } = props;
  const offer = !props.missingChoice;
  return (
    <>
      <div className="gallery-sidebar">
        {header}
        <div className="gallery-action">
          {offer ? (
            <>
              <strong>
                {pack.name} · {formatPrice(pack.price)}
              </strong>
              <Link prefetch={false} href={open(pack.code)}>
                See inside ›
              </Link>
              <PackOffer pack={pack} rip={rip} />
              {props.playTogether}
            </>
          ) : (
            <p role="status">Choose a Pack to continue.</p>
          )}
        </div>
      </div>
      <section className="layout-gallery">
        {props.recovery}
        <h2 className="layout-heading">Choose a Pack</h2>
        {filters}
        <div className="gallery-grid">
          {shown.map((item) => {
            const active = offer && pack === item;
            const face = (
              <>
                <Pouch item={item} seal={seal} active={active} />
                <span>{choiceName(item, shown)}</span>
              </>
            );
            const name = `${item.name} ${formatPrice(item.price)}`;
            return (
              <article key={item.code} data-choice={item.code}>
                <Button
                  size="text"
                  variant="quiet"
                  className="gallery-choice"
                  aria-label={name}
                  aria-pressed={active}
                  onClick={() => choose(item.code)}
                >
                  {face}
                  <strong>{formatPrice(item.price)}</strong>
                </Button>
                <Link
                  prefetch={false}
                  href={open(item.code)}
                  className="gallery-choice"
                  aria-label={`See what's inside ${name}`}
                >
                  {face}
                  <span className="gallery-inside">See inside ›</span>
                </Link>
                <div className="gallery-action">
                  <PackFacts pack={item} sellBack />
                  <RowRip item={item} props={props} />
                  {active && props.playTogether}
                </div>
              </article>
            );
          })}
        </div>
        {offer && <SelectedOdds pack={pack} shown={shown} />}
      </section>
    </>
  );
}
