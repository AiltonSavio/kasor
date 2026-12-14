"use client";

import { usePathname } from "next/navigation";
import { CREATOR_PAGES } from "@/lib/routes";
import { TabBar } from "./Navigation";
import { SiteFooter } from "./SiteFooter";
import { useShowsSiteChrome } from "./useNav";
import { useWallet } from "./WalletContext";

/** The footer and the tab bar, left out of another app's checkout window. */
export function SiteChrome() {
  const { wallet } = useWallet();
  const path = usePathname();
  const creator =
    path === CREATOR_PAGES || path === "/token-pack/preview" || path === "/dev/screens/creator-no-wallet";
  if (!useShowsSiteChrome() || (creator && !wallet)) return null;
  return (
    <>
      <SiteFooter />
      <TabBar />
    </>
  );
}
