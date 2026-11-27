import { PRODUCT_NAME } from "./brand";
import { NETWORK } from "./config";
import type { TermsNames } from "./termsText";

/**
 * The names the Terms use, in one place, in this config file and not in the page's text. The operator is Ailton, as an
 * individual, with the contact he gave on 2026-11-23. If either value is ever emptied a mainnet build shows no Terms
 * page. The product's name comes from `brand.ts`, and the vault company and the venue are named in
 * plain text only, so each can be changed with one edit.
 */
export const OPERATOR_NAME = "Ailton Sávio Sacramento Júnior";
export const OPERATOR_EMAIL = "ailtossjr@gmail.com";

export const TERMS_NAMES: TermsNames = {
  product: PRODUCT_NAME,
  operator: OPERATOR_NAME.trim(),
  email: OPERATOR_EMAIL.trim(),
  vault: "Collector Crypt",
  venue: "Jupiter",
};

/**
 * Whether the operator has approved the Terms and Risks text. He read and approved it on 2026-11-24. If it is ever set back to
 * false, a mainnet build has no Terms page (a 404) and no link to it until he approves the new text.
 */
export const TERMS_APPROVED = true;

export const TERMS_AVAILABLE_NOW = {
  network: NETWORK,
  operatorName: OPERATOR_NAME,
  operatorEmail: OPERATOR_EMAIL,
  approved: TERMS_APPROVED,
} as const;
