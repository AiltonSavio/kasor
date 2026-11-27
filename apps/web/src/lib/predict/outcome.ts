import { betSummary, type StoredBet } from "./store";

export type OutcomeTone = "profit" | "loss" | "neutral";

/**
 * The colour of an outcome's tag, from the words the Player chose: Up and Yes are green, Down and No are red, and a team has
 * none. Never from the side of the contract: a bet on Down is bought as YES on the Down market, and a tag that read "Yes" for
 * it (Seeker run 2026-11-26) named something the Player never chose.
 */
export function outcomeTone(label: string): OutcomeTone {
  if (/^(up|yes)\b/i.test(label.trim())) return "profit";
  if (/^(down|no)\b/i.test(label.trim())) return "loss";
  return "neutral";
}

/** The chosen outcome as every screen names it: the Player's own words and their tone, the same in a list and on the bet. */
export function betOutcome(bet: Exclude<StoredBet, { kind: "failed" }>): {
  label: string;
  tone: OutcomeTone;
} {
  const { label } = betSummary(bet);
  return { label, tone: outcomeTone(label) };
}
