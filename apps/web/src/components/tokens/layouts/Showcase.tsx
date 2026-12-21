import Link from "next/link";
import { hexToRgb } from "@/lib/carousel";
import { accentFor, formatPrice } from "@/lib/packs";
import { Button } from "../../Button";
import { PackArt } from "../../PackArt";
import { VaultStage } from "../../VaultStage";
import { WhatsInside } from "../../WhatsInside";
import type { LayoutProps } from "../TokenShelf";
import { choiceName, PackOffer, Pouch } from "./parts";

export function Showcase({
  shelf: { shown, pack },
  seal,
  choose,
  open,
  rip,
  playTogether,
  filters,
}: LayoutProps) {
  return (
    <section className="layout-showcase">
      <h2 className="layout-heading">Choose a Pack</h2>
      {filters}
      <div className="showcase-list">
        {shown.map((item) => (
          <Button
            size="text"
            variant="quiet"
            key={item.code}
            data-choice={item.code}
            aria-pressed={item === pack}
            onClick={() => choose(item.code)}
          >
            <Pouch item={item} seal={seal} small />
            <span>{choiceName(item, shown)}</span>
            <strong>{formatPrice(item.price)}</strong>
          </Button>
        ))}
      </div>
      <div className="showcase-focus">
        <VaultStage className="pack-stage" glow={hexToRgb(accentFor(pack.price))}>
          <Link href={open(pack.code)} className="pack-page-art" aria-label="See what's inside">
            <PackArt pack={pack} {...seal} priority="high" accent={accentFor(pack.price)} />
          </Link>
        </VaultStage>
        <Link href={open(pack.code)}>
          See what's inside →<h2 className="pack-title">{pack.name} ›</h2>
        </Link>
        <PackOffer pack={pack} rip={rip} />
        <WhatsInside pack={pack}>{playTogether}</WhatsInside>
      </div>
    </section>
  );
}
