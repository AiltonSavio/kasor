export type PacksVariant = "free" | "case";

export const packsVariant = (search: string): PacksVariant =>
  new URLSearchParams(search).get("packs") === "case" ? "case" : "free";
