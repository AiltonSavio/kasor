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
 * already limits to what the platform allows (`pageActions`). A token visitor with no creator's page gets neither. A
 * Card from Kasor's own Packs gets both while the platform lends (`platform`, the Attestor's word), and neither when
 * it does not: no screen shows a Borrow it cannot open.
 */
export function lendingOn(facts: { loan: boolean; from: BoughtFrom; platform: boolean }): Lending {
  const { loan, from, platform } = facts;
  if (loan) return { borrow: true, ripAgain: true };
  if (from === "kasor") return platform ? { borrow: true, ripAgain: true } : LENDING_OFF;
  const borrow = from?.borrow === true;
  return { borrow, ripAgain: borrow && from?.ripAgain === true };
}
