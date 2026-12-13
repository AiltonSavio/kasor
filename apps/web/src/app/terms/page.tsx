import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Button } from "@/components/Button";
import { GuideLinks } from "@/components/GuideLinks";
import { SiteHeader } from "@/components/SiteHeader";
import { NETWORK } from "@/lib/config";
import { readLoanTerms } from "@/lib/loanTerms";
import { TERMS_AVAILABLE_NOW, TERMS_NAMES } from "@/lib/operator";
import { HOME, TERMS_RISKS_ID } from "@/lib/routes";
import { offeredOn } from "@/lib/siteOffers";
import { mainnetTerms, riskGroups, type TermsSection, termsAvailable } from "@/lib/termsText";

export const metadata: Metadata = { title: `Terms · ${TERMS_NAMES.product}` };

export const revalidate = 300;

export default async function Page() {
  if (!termsAvailable(TERMS_AVAILABLE_NOW)) notFound();
  const offered = offeredOn(NETWORK);
  const sections: TermsSection[] =
    NETWORK === "mainnet"
      ? mainnetTerms(TERMS_NAMES, { offered, limits: offered.lending ? await readLoanTerms() : undefined })
      : [];
  const groups = riskGroups(TERMS_NAMES, offered);
  return (
    <div className="page">
      <SiteHeader />
      <main className="terms">
        <h1 className="terms-title">Terms</h1>
        {sections.map((section) => (
          <section key={section.heading}>
            <h2 className="terms-sub">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
        ))}
        <section aria-labelledby={TERMS_RISKS_ID}>
          <h2 id={TERMS_RISKS_ID} className="terms-sub">
            Risks
          </h2>
          {groups.map((group) => (
            <section
              key={group.id}
              className="terms-risks"
              aria-label={groups.length > 1 ? undefined : group.heading}
            >
              {groups.length > 1 ? <h3 className="terms-group">{group.heading}</h3> : null}
              <ol className="terms-list">
                {group.risks.map((risk) => (
                  <li key={risk.title}>
                    <strong className="terms-risk-title">{risk.title}</strong> {risk.text}
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </section>
        <GuideLinks />
        <p>
          <Button variant="quiet" size="text" href={HOME}>
            Back to the packs
          </Button>
        </p>
      </main>
    </div>
  );
}
