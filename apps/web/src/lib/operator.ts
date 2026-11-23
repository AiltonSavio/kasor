import { NETWORK } from "./config";
import type { TermsNames } from "./termsText";

/**
 * The names the Terms use, in one place, in this config file and not in the page's text. The operator is Ailton, as an
 * individual, with the contact he gave on 2026-11-23. If either value is ever emptied a mainnet build shows no Terms
 * page. The product's working name stays here until ticket 17 picks one, and the vault company and the venue are named in
 * plain text only, so each can be changed with one edit.
 */
export const OPERATOR_NAME = "Ailton Sávio Sacramento Júnior";
export const OPERATOR_EMAIL = "ailtossjr@gmail.com";

export const TERMS_NAMES: TermsNames = {
  product: "Card Margin",
  operator: OPERATOR_NAME.trim(),
  email: OPERATOR_EMAIL.trim(),
  vault: "Collector Crypt",
  venue: "Jupiter",
};

/**
 * Whether the operator has approved the Terms and Risks text. False until he has: a mainnet build then has no Terms page
 * (a 404) and no link to it. Set it to true in the same commit that records his approval.
 */
export const TERMS_APPROVED = false;

/** A build made on purpose to preview the draft on mainnet: `NEXT_PUBLIC_NETWORK=mainnet NEXT_PUBLIC_TERMS_PREVIEW=1`. */
const TERMS_PREVIEW = process.env.NEXT_PUBLIC_TERMS_PREVIEW === "1";

export const TERMS_AVAILABLE_NOW = {
  network: NETWORK,
  operatorName: OPERATOR_NAME,
  operatorEmail: OPERATOR_EMAIL,
  approved: TERMS_APPROVED,
  preview: TERMS_PREVIEW,
} as const;
