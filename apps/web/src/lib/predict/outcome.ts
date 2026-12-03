import { betSummary, type StoredBet } from "./store";

export type OutcomeTone = "profit" | "loss" | "neutral";

export function outcomeTone(label: string): OutcomeTone {
  if (/^(up|yes)\b/i.test(label.trim())) return "profit";
  if (/^(down|no)\b/i.test(label.trim())) return "loss";
  return "neutral";
}

export function betOutcome(bet: Exclude<StoredBet, { kind: "failed" }>): {
  label: string;
  tone: OutcomeTone;
} {
  const { label } = betSummary(bet);
  return { label, tone: outcomeTone(label) };
}
