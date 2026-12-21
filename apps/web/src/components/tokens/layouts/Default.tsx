import Link from "next/link";
import { PackCarousel } from "../../PackCarousel";
import { WhatsInside } from "../../WhatsInside";
import type { LayoutProps } from "../TokenShelf";
import { PackOffer } from "./parts";

/** The shelf's Pack on a phone is 70% of its case, sized by the screen's height (`mint-store.css`); wider screens keep the carousel's own size. */
const SHELF_PACK_SIZES =
  "(max-width: 800px) min(52vw, max(99px, calc((100svh - 485px) * 0.483))), min(41.44vw, clamp(99px, calc((100svh - 480px) * 0.3864), 246px), 246px)";

export function DefaultLayout({
  shelf: { shown, index, pack },
  choose,
  seal,
  open,
  rip,
  playTogether,
  onOpen,
  filters,
}: LayoutProps) {
  return (
    <>
      {filters}
      <PackCarousel
        {...seal}
        sizes={SHELF_PACK_SIZES}
        key={shown.map((p) => p.code).join(",")}
        packs={shown}
        index={index}
        onIndex={(i) => choose(shown[i].code)}
        onOpen={(i) => onOpen(shown[i].code)}
        leaving={false}
      />
      <div className="tk-pack pack-info still">
        <h2 className="pack-title">
          {pack.name}
          <Link href={open(pack.code)} aria-label="See what's inside" className="pack-title-link">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
          </Link>
        </h2>
        <PackOffer pack={pack} rip={rip} />
        {playTogether}
      </div>
      <WhatsInside pack={pack} />
    </>
  );
}
