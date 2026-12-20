import { PRODUCT_NAME } from "./brand";
import type { Hidden } from "./hidden";
import type { NavItem } from "./navigation";
import { DEVELOPERS_CHECKOUT, TERMS, TERMS_RISKS } from "./routes";

/** Kasor's own account on X: never x.com itself. */
export const X_URL = "https://x.com/kasorapp";

export const FOOTER_INDEPENDENT = `${PRODUCT_NAME} is an independent app.`;

export type FooterItem =
  | { kind: "screen"; label: string; href: string }
  /** One of the tab bar's destinations: tapped, it follows the tab's rule (a wallet's own screen asks for one first). */
  | { kind: "destination"; label: string; item: NavItem }
  | { kind: "guide"; label: string }
  | { kind: "chain"; label: string };

export type FooterGroup = { id: "product" | "learn" | "network"; title: string; items: FooterItem[] };

/** How it works, in the footer and on the Terms page: it opens the overview of every story the Player can see. */
export const GUIDE_LINK = { kind: "guide", label: "How it works" } as const satisfies FooterItem;

export function footerGroups({
  nav,
  terms,
  hidden = [],
}: {
  nav: readonly NavItem[];
  terms: boolean;
  hidden?: Hidden[];
}): FooterGroup[] {
  return [
    {
      id: "product",
      title: "Product",
      items: nav.map((item) => ({ kind: "destination", label: item.label, item })),
    },
    {
      id: "learn",
      title: "Learn",
      items: [
        GUIDE_LINK,
        ...(terms
          ? ([
              { kind: "screen", label: "Risks", href: TERMS_RISKS },
              { kind: "screen", label: "Terms", href: TERMS },
            ] satisfies FooterItem[])
          : []),
        ...(hidden.includes("checkout")
          ? []
          : [{ kind: "screen", label: "Developers", href: DEVELOPERS_CHECKOUT } satisfies FooterItem]),
      ],
    },
    {
      id: "network",
      title: "Network",
      items: [{ kind: "chain", label: "Solana" }],
    },
  ];
}
