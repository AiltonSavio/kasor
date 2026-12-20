"use client";

import type { ReactNode } from "react";
import { TokenReadError } from "@/lib/data/tokenPacks";
import { IntentLink } from "../IntentLink";
import { SiteHeader } from "../SiteHeader";

export function TokenFrame({
  back,
  action,
  children,
}: {
  action?: ReactNode;
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <div className="page tk-page">
      <SiteHeader />
      <div className="pack-page-bar tk-head">
        {back ? (
          <IntentLink href={back.href} className="tk-back">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
            {back.label}
          </IntentLink>
        ) : null}
        {action}
      </div>
      <main className="tk-stage">{children}</main>
    </div>
  );
}

export const tokenErrorMessage = (error: unknown) =>
  error instanceof TokenReadError ? error.message : "This can't be read right now. Try again.";
