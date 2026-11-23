import type { Metadata } from "next";
import Link from "next/link";
import { GuideLink } from "@/components/GuideLink";
import { SiteHeader } from "@/components/SiteHeader";
import { RISKS } from "@/lib/risks";
import { HOME } from "@/lib/routes";

export const metadata: Metadata = { title: "Terms · Card Margin" };

/** The Terms page: for now the five risk statements, unchanged (ticket 27 writes the real Terms here). */
export default function Page() {
  return (
    <div className="page">
      <SiteHeader />
      <main className="terms">
        <h1 className="terms-title">Terms</h1>
        <h2 className="terms-sub">Risks</h2>
        <ol className="terms-list">
          {RISKS.map((risk) => (
            <li key={risk}>{risk}</li>
          ))}
        </ol>
        <p>
          <GuideLink className="link-btn" />
        </p>
        <p>
          <Link href={HOME} className="link-btn">
            Back to the packs
          </Link>
        </p>
      </main>
    </div>
  );
}
