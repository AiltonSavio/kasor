import { PRODUCT_NAME } from "./brand";
import { NETWORK } from "./config";
import type { TermsNames } from "./termsText";

export const OPERATOR_NAME = "Ailton Sávio Sacramento Júnior";
export const OPERATOR_EMAIL = "ailtossjr@gmail.com";

export const TERMS_NAMES: TermsNames = {
  product: PRODUCT_NAME,
  operator: OPERATOR_NAME.trim(),
  email: OPERATOR_EMAIL.trim(),
  vault: "Collector Crypt",
  venue: "Jupiter",
};

export const TERMS_APPROVED = true;

export const TERMS_AVAILABLE_NOW = {
  network: NETWORK,
  operatorName: OPERATOR_NAME,
  operatorEmail: OPERATOR_EMAIL,
  approved: TERMS_APPROVED,
} as const;
