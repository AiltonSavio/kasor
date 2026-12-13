import type { CreatorActions } from "./tokenPack/community";

export type Lending = { borrow: boolean; ripAgain: boolean };

export const LENDING_OFF: Lending = { borrow: false, ripAgain: false };

/**
 * Whether a screen shows Borrow (its button, its tile, its notices) and Rip again for a Card: where a Loan already
 * exists on it, or where the creator's page it came from switched Borrow on. The page's actions arrive from the server
 * already limited to what the platform allows (`pageActions`), so a page alone never turns lending on where it is off.
 */
export function lendingOn(facts: { loan: boolean; page: CreatorActions | null | undefined }): Lending {
  if (facts.loan) return { borrow: true, ripAgain: true };
  const borrow = facts.page?.borrow === true;
  return { borrow, ripAgain: borrow && facts.page?.ripAgain === true };
}
