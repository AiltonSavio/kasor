"use client";

import { TabBar } from "./Navigation";
import { SiteFooter } from "./SiteFooter";
import { useShowsSiteChrome } from "./useNav";

/** The footer and the tab bar, left out of another app's checkout window. */
export function SiteChrome() {
  if (!useShowsSiteChrome()) return null;
  return (
    <>
      <SiteFooter />
      <TabBar />
    </>
  );
}
