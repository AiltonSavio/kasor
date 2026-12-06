import { CARDS } from "@/lib/routes";
import { IntentLink } from "./IntentLink";

export function BackToCards({ className = "" }: { className?: string }) {
  return (
    <IntentLink href={CARDS} className={`back-arrow ${className}`.trim()} aria-label="Back to Your Cards">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
    </IntentLink>
  );
}
