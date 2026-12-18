import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Button } from "@/components/Button";
import { GuideLinks } from "@/components/GuideLinks";
import { SiteHeader } from "@/components/SiteHeader";
import { NETWORK } from "@/lib/config";
import { pageTitle } from "@/lib/linkPreview";
import { readLoanTerms } from "@/lib/loanTerms";
import { TERMS_AVAILABLE_NOW, TERMS_NAMES } from "@/lib/operator";
import { HOME, TERMS_RISKS_ID } from "@/lib/routes";
import { offeredOn } from "@/lib/siteOffers";
import { mainnetTerms, riskGroups, type TermsSection, termsAvailable } from "@/lib/termsText";

/** Devnet states no Terms, so its page is the Risks alone. */
const STATES_TERMS = NETWORK === "mainnet";

export const metadata: Metadata = { title: pageTitle(STATES_TERMS ? "Terms" : "Risks") };

export const revalidate = 300;

type Row = { title: string; words: ReactNode };

/** One numbered list of definitions: the title beside its words on a wide screen, above them on a phone. */
function Definitions({ rows, level }: { rows: Row[]; level: "h2" | "h3" }) {
  const Title = level;
  return (
    <ol className="defs">
      {rows.map((row, i) => (
        <li key={row.title} className="def">
          <span className="def-num" aria-hidden="true">
            {String(i + 1).padStart(2, "0")}
          </span>
          <Title className="def-title">{row.title}</Title>
          <div className="def-text">{row.words}</div>
        </li>
      ))}
    </ol>
  );
}

export default async function Page() {
  if (!termsAvailable(TERMS_AVAILABLE_NOW)) notFound();
  const offered = offeredOn(NETWORK);
  const sections: TermsSection[] = STATES_TERMS
    ? mainnetTerms(TERMS_NAMES, { offered, limits: offered.lending ? await readLoanTerms() : undefined })
    : [];
  const groups = riskGroups(TERMS_NAMES, offered);
  const risks = groups.map((group) => (
    <section key={group.id} aria-label={group.heading}>
      {groups.length > 1 ? <h3 className="defs-group">{group.heading}</h3> : null}
      <Definitions
        level={STATES_TERMS ? "h3" : "h2"}
        rows={group.risks.map((risk) => ({ title: risk.title, words: <p>{risk.text}</p> }))}
      />
    </section>
  ));
  return (
    <div className="page">
      <SiteHeader />
      <main className="defs-page">
        {STATES_TERMS ? (
          <>
            <header className="defs-head">
              <h1 className="defs-heading">Terms</h1>
              <a className="defs-jump" href={`#${TERMS_RISKS_ID}`}>
                Jump to Risks ↓
              </a>
            </header>
            <Definitions
              level="h2"
              rows={sections.map((section) => ({
                title: section.heading,
                words: (
                  <>
                    {section.paragraphs.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                    {section.link ? (
                      <p>
                        <a href={section.link.href} target="_blank" rel="noopener noreferrer">
                          {section.link.text}
                        </a>
                      </p>
                    ) : null}
                  </>
                ),
              }))}
            />
            <section aria-labelledby={TERMS_RISKS_ID}>
              <h2 id={TERMS_RISKS_ID} className="defs-heading">
                Risks
              </h2>
              {risks}
            </section>
          </>
        ) : (
          <>
            <h1 id={TERMS_RISKS_ID} className="defs-heading">
              Risks
            </h1>
            {risks}
          </>
        )}
        <nav className="defs-foot" aria-label="More">
          <Button variant="quiet" size="text" href={HOME}>
            Back to the packs →
          </Button>
          <GuideLinks />
        </nav>
      </main>
    </div>
  );
}
