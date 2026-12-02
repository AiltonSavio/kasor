import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Button } from "@/components/Button";
import { GuideLink } from "@/components/GuideLink";
import { SiteHeader } from "@/components/SiteHeader";
import type { LoanTerms } from "@/lib/borrow";
import { NETWORK } from "@/lib/config";
import { readLoanTerms } from "@/lib/loanTerms";
import { TERMS_AVAILABLE_NOW, TERMS_NAMES } from "@/lib/operator";
import { RISKS } from "@/lib/risks";
import { HOME, TERMS_RISKS_ID } from "@/lib/routes";
import { MAINNET_RISKS, mainnetTerms, termsAvailable } from "@/lib/termsText";

export const metadata: Metadata = { title: `Terms · ${TERMS_NAMES.product}` };

/** The Terms state the Config's share, fee and caps, which the admin can change without a release: read again every 5 minutes. */
export const revalidate = 300;

/**
 * The Terms page. Devnet keeps the five risk statements of the sandbox. A mainnet build shows the Terms, the Risks and
 * the privacy section, and shows nothing (a 404) while the operator's name or contact email is not set.
 */
export default async function Page() {
  if (!termsAvailable(TERMS_AVAILABLE_NOW)) notFound();
  if (NETWORK === "mainnet") return <MainnetPage limits={await readLoanTerms()} />;
  return (
    <div className="page">
      <SiteHeader />
      <main className="terms">
        <h1 className="terms-title">Terms</h1>
        <h2 id={TERMS_RISKS_ID} className="terms-sub">
          Risks
        </h2>
        <ol className="terms-list">
          {RISKS.map((risk) => (
            <li key={risk}>{risk}</li>
          ))}
        </ol>
        <p>
          <GuideLink />
        </p>
        <p>
          <Button variant="quiet" size="text" href={HOME}>
            Back to the packs
          </Button>
        </p>
      </main>
    </div>
  );
}

function MainnetPage({ limits }: { limits: LoanTerms }) {
  const sections = mainnetTerms(TERMS_NAMES, undefined, limits);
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
        <section>
          <h2 id={TERMS_RISKS_ID} className="terms-sub">
            Risks
          </h2>
          <ol className="terms-list">
            {MAINNET_RISKS(TERMS_NAMES).map((risk) => (
              <li key={risk}>{risk}</li>
            ))}
          </ol>
        </section>
        <p>
          <GuideLink />
        </p>
        <p>
          <Button variant="quiet" size="text" href={HOME}>
            Back to the packs
          </Button>
        </p>
      </main>
    </div>
  );
}
