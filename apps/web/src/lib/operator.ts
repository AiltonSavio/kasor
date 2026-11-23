import { NETWORK } from "./config";
import type { TermsNames } from "./termsText";

/**
 * The names the Terms use, in one place. The operator's full name and contact email come from the environment at build
 * time (`NEXT_PUBLIC_OPERATOR_NAME`, `NEXT_PUBLIC_OPERATOR_EMAIL`) and are empty until they are set: a mainnet build
 * shows no Terms page while either is empty. The product's working name stays here until ticket 17 picks one, and the
 * vault company and the venue are named in plain text only, so each can be changed with one edit.
 */
export const OPERATOR_NAME = process.env.NEXT_PUBLIC_OPERATOR_NAME ?? "";
export const OPERATOR_EMAIL = process.env.NEXT_PUBLIC_OPERATOR_EMAIL ?? "";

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
