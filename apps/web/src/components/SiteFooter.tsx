"use client";

import Link from "next/link";
import { TERMS_AVAILABLE_NOW } from "@/lib/operator";
import { termsAvailable } from "@/lib/termsText";
import { DevnetStrip } from "./DevnetStrip";
import { GuideLink } from "./GuideLink";
import { useShownNetwork } from "./useNav";

/** The foot of every screen, drawn for the network the screen shows: the build's, or a `/dev` fixture's. */
export function SiteFooter() {
  const network = useShownNetwork();
  return (
    <footer className="site-foot">
      {network === "devnet" ? <DevnetStrip /> : null}
      <GuideLink />
      {termsAvailable({ ...TERMS_AVAILABLE_NOW, network }) ? (
        <>
          {" · "}
          <Link href="/terms">Terms</Link>
        </>
      ) : null}
    </footer>
  );
}
