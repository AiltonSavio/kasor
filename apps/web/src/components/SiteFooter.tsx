"use client";

import { lazy, Suspense } from "react";
import { PRODUCT_LINE, PRODUCT_NAME } from "@/lib/brand";
import { FOOTER_INDEPENDENT, type FooterItem, footerGroups, X_URL } from "@/lib/footer";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { termsAvailable } from "@/lib/termsAvailable";
import { useGuide } from "./GuideProvider";
import { IntentLink } from "./IntentLink";
import { NavLink } from "./NavLink";
import { Seal } from "./Seal";
import { CoinGeckoWords } from "./tokens/CoinGeckoWords";
import { useHidden } from "./useHidden";
import { useNavItems, useShownNetwork } from "./useNav";

const DevnetStrip =
  process.env.NEXT_PUBLIC_NETWORK === "mainnet"
    ? () => null
    : lazy(() => import("./DevnetStrip").then((m) => ({ default: m.DevnetStrip })));

export function SiteFooter() {
  const network = useShownNetwork();
  const groups = footerGroups({
    nav: useNavItems(),
    hidden: useHidden(),
    terms: termsAvailable({ ...TERMS_AVAILABLE_NOW, network }),
  });
  return (
    <footer className="site-foot">
      <div className="foot-about">
        <p className="foot-brand">
          <Seal className="foot-seal" />
          {PRODUCT_NAME}
        </p>
        <p className="foot-line">{PRODUCT_LINE}</p>
      </div>
      {groups.map((group) => (
        <section key={group.id} className={`foot-${group.id}`}>
          <h2 id={`foot-${group.id}-title`} className="foot-title">
            {group.title}
          </h2>
          <ul className="foot-links" aria-labelledby={`foot-${group.id}-title`}>
            {group.items.map((item) => (
              <li key={item.label}>
                <FootItem item={item} />
              </li>
            ))}
          </ul>
          {group.id === "network" ? (
            <Suspense fallback={null}>
              <DevnetStrip />
            </Suspense>
          ) : null}
        </section>
      ))}
      <div className="foot-base">
        <div className="foot-notes">
          <p>{FOOTER_INDEPENDENT}</p>
          <CoinGeckoWords className="foot-credit" />
        </div>
        <a className="foot-x" href={X_URL} target="_blank" rel="noopener noreferrer">
          <span className="visually-hidden">X</span>
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path
              fill="currentColor"
              d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
            />
          </svg>
        </a>
      </div>
    </footer>
  );
}

function FootItem({ item }: { item: FooterItem }) {
  const { openGuide } = useGuide();
  if (item.kind === "chain") return <SolanaLogo name={item.label} />;
  if (item.kind === "screen") return <IntentLink href={item.href}>{item.label}</IntentLink>;
  if (item.kind === "destination") return <NavLink item={item.item}>{item.label}</NavLink>;
  return (
    <button type="button" className="link" onClick={() => void openGuide()}>
      {item.label}
    </button>
  );
}

function SolanaLogo({ name }: { name: string }) {
  return <span className="foot-chain" role="img" aria-label={name} />;
}
