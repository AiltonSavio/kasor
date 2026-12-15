import { preload } from "react-dom";

/** The treasury behind a Card: one picture, tinted by the Card's tier in CSS (`.treasury::before`). */
export const TREASURY_ART = "/vault/treasury-stage.webp";

/** The widest window that gets the vault's small art; the CSS switches at the same width. */
export const SMALL_ART_TO = 600;

const VAULT_ART = {
  floor: ["/vault/small/ground.webp", "/vault/ground.webp"],
  beam: ["/vault/small/spot.webp", "/vault/spot.webp"],
  case: ["/vault/small/case.webp", "/vault/case.webp"],
} as const;
export type VaultPart = keyof typeof VAULT_ART | "door";

/** Every picture a stage draws, by the window it is drawn for. */
export function vaultArt(parts: readonly VaultPart[]): { href: string; media?: string }[] {
  return parts.flatMap((part) =>
    part === "door"
      ? [{ href: "/vault/door.webp" }]
      : [
          { href: VAULT_ART[part][0], media: `(max-width: ${SMALL_ART_TO}px)` },
          { href: VAULT_ART[part][1], media: `(min-width: ${SMALL_ART_TO + 1}px)` },
        ],
  );
}

/** Asks for a stage's pictures with the page, so the first frame that draws the stage draws it whole. */
export function preloadVault(parts: readonly VaultPart[]) {
  for (const { href, media } of vaultArt(parts)) preload(href, { as: "image", media });
}

export function preloadTreasury() {
  preload(TREASURY_ART, { as: "image", fetchPriority: "high" });
}
