import { NETWORK } from "./config";
import type { TermsNames } from "./termsText";

/**
 * The names the Terms use, in one place, in this config file and not in the page's text. The operator is Ailton, as an
 * individual, with the contact he gave on 2026-11-23; `NEXT_PUBLIC_OPERATOR_NAME` and `NEXT_PUBLIC_OPERATOR_EMAIL` override
 * them at build time (see `.env.example`). If either value is ever emptied a mainnet build shows no Terms
 * page. The product's working name stays here until ticket 17 picks one, and the vault company and the venue are named in
 * plain text only, so each can be changed with one edit.
 */
export const OPERATOR_NAME = process.env.NEXT_PUBLIC_OPERATOR_NAME ?? "Ailton Sávio Sacramento Júnior";
export const OPERATOR_EMAIL = process.env.NEXT_PUBLIC_OPERATOR_EMAIL ?? "ailtossjr@gmail.com";

export const TERMS_NAMES: TermsNames = {
  product: "Card Margin",
  operator: OPERATOR_NAME.trim(),
  email: OPERATOR_EMAIL.trim(),
  vault: "Collector Crypt",
  venue: "Jupiter",
};

export const TERMS_AVAILABLE_NOW = {
  network: NETWORK,
  operatorName: OPERATOR_NAME,
  operatorEmail: OPERATOR_EMAIL,
} as const;
