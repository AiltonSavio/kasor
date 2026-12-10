import { NETWORK } from "./config";
import { networkHides } from "./hidden";

export const PRODUCT_NAME = "Kasor";

export const PRODUCT_LINE = networkHides(NETWORK, "predictions")
  ? "Rip card packs, borrow against the Cards you pull and split a pack with friends."
  : "Rip card packs, borrow against the Cards you pull, split a pack with friends and bet on predictions.";
