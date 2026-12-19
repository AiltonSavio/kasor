import { PRODUCT_NAME } from "./brand";
import { NETWORK } from "./config";
import type { TermsNames } from "./termsText";

export const OPERATOR_EMAIL = "hello@kasor.app";

export const TERMS_NAMES: TermsNames = {
  product: PRODUCT_NAME,
  email: OPERATOR_EMAIL.trim(),
  venue: "Phoenix",
};

export const TERMS_APPROVED = true;

export const TERMS_AVAILABLE_NOW = {
  network: NETWORK,
  operatorEmail: OPERATOR_EMAIL,
  approved: TERMS_APPROVED,
} as const;
