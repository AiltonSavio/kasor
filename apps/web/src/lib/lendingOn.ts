import type { CreatorActions } from "./tokenPack/community";

export type Lending = { borrow: boolean; ripAgain: boolean };

export const LENDING_OFF: Lending = { borrow: false, ripAgain: false };

/**
 * Where a Card was bought, as the lending rule reads it: a creator's page (its switches), a token checkout with no
 * creator's page (null), Kasor's own Packs ("kasor"), or not known yet (undefined).
 */
export type BoughtFrom = CreatorActions | null | "kasor" | undefined;

/**
 * Whether a screen shows Borrow (its button, its tile, its notices) and Rip again for a Card. A Loan already on the
 * Card keeps both, so it stays reachable. A Card from a token page follows its creator's switches, which the server
 * already limits to what the platform allows (`pageActions`). Any other Card (a token checkout with no creator's page,
 * Kasor's own Packs, or not known yet) gets neither.
 */
export function lendingOn(facts: { loan: boolean; from: BoughtFrom }): Lending {
  const { loan, from } = facts;
  if (loan) return { borrow: true, ripAgain: true };
  if (from === "kasor") return LENDING_OFF;
  const borrow = from?.borrow === true;
  return { borrow, ripAgain: borrow && from?.ripAgain === true };
}
