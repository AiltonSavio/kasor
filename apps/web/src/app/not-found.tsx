import type { Metadata } from "next";
import { Button } from "@/components/Button";
import { SiteHeader } from "@/components/SiteHeader";
import { pageTitle } from "@/lib/linkPreview";
import { HOME, TOKENS } from "@/lib/routes";
import "@/components/empty-cards.css";
import "./not-found.css";

export const metadata: Metadata = { title: pageTitle("Page not found") };

/** Any address with no page behind it: the empty slab of Your Cards, its label reading 404, and two ways on. */
export default function NotFound() {
  return (
    <div className="page">
      <SiteHeader />
      <main className="cards-screen">
        <section className="vault-empty missing-page">
          <div className="vault-empty-stage" aria-hidden="true">
            <span className="missing-code">404</span>
          </div>
          <h1>This page isn’t here</h1>
          <p>The link may be old or mistyped.</p>
          <Button variant="primary" href={HOME}>
            Back to Home
          </Button>
          <Button variant="quiet" href={TOKENS}>
            See all tokens
          </Button>
        </section>
      </main>
    </div>
  );
}
