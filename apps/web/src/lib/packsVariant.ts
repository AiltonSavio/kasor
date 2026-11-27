/** How the carousel shows a pack: floating under the spotlight (the default), or standing in a glass case (`?packs=case`). */
export type PacksVariant = "free" | "case";

export const packsVariant = (search: string): PacksVariant =>
  new URLSearchParams(search).get("packs") === "case" ? "case" : "free";
