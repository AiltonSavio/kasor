import { outcomeTone } from "./outcome";
import type { PredictKind } from "./rule";

const VERSUS = /\s+vs\.?\s+/i;
const LEAGUE = /^([^:]{1,24}):\s+/;

const KIND_WORD: Record<PredictKind, string> = { sports: "Game", crypto: "Crypto" };

export function questionOf(title: string, strike?: string): string {
  const text = title.trim();
  if (text.endsWith("?"))
    return text
      .replace(/\s*_{2,}\s*/, strike ? ` ${strike} ` : " … ")
      .replace(/\s+\?$/, "?")
      .replace(/ +/g, " ");
  const teams = text.replace(LEAGUE, "").split(VERSUS);
  if (teams.length === 2) return `Who wins, ${teams[0]} or ${teams[1]}?`;
  return `${text}?`;
}

export function sublineOf(title: string, kind: PredictKind, closes: string): string {
  const league = LEAGUE.exec(title)?.[1];
  const what = league ?? KIND_WORD[kind];
  return `${what} · ${closes.charAt(0).toUpperCase()}${closes.slice(1)}`;
}

export function outcomeIcon(label: string): "up" | "down" | undefined {
  if (/^(up|yes)$/i.test(label)) return "up";
  if (/^(down|no)$/i.test(label)) return "down";
  return undefined;
}

export function answerTone(label: string): "profit" | "loss" | undefined {
  if (/^yes$/i.test(label.trim())) return "profit";
  if (/^no$/i.test(label.trim())) return "loss";
  if (/^(yes|no)\b/i.test(label.trim())) return undefined;
  const tone = outcomeTone(label);
  return tone === "neutral" ? undefined : tone;
}

export function paysLine(label: string, payout: string, estimate = false): string {
  return estimate ? `Pays about ${payout} on ${label}, before fees` : `Pays ${payout} on ${label}`;
}
