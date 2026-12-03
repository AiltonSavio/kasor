import { outcomeTone } from "./outcome";
import type { PredictKind } from "./rule";

const ROUND = /^(.+?) Up or Down\b/i;
const TIME = /(\d{1,2}(?::\d{2})?)\s?([AP]M)/gi;
const VERSUS = /\s+vs\.?\s+/i;
const LEAGUE = /^([^:]{1,24}):\s+/;

const KIND_WORD: Record<PredictKind, string> = { sports: "Game", crypto: "Crypto", round: "BTC round" };

function times(title: string): string[] {
  return [...title.matchAll(TIME)].map((m) => `${m[1]} ${(m[2] ?? "").toUpperCase()}`);
}

export function questionOf(title: string, strike?: string): string {
  const round = ROUND.exec(title);
  const end = times(title).at(-1);
  if (round && end) return `${round[1]} up or down by ${end} ET?`;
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
  const round = ROUND.exec(title);
  const league = LEAGUE.exec(title)?.[1];
  const what = round ? `${round[1]} Up or Down` : (league ?? KIND_WORD[kind]);
  return `${what} · ${closes.charAt(0).toUpperCase()}${closes.slice(1)}`;
}

export function roundWindow(title: string): string | undefined {
  if (!ROUND.test(title)) return undefined;
  const [start, end] = times(title);
  if (!start || !end) return undefined;
  const [startClock, startHalf] = start.split(" ");
  const [endClock, endHalf] = end.split(" ");
  return startHalf === endHalf ? `${startClock}–${endClock} ${endHalf} ET` : `${start}–${end} ET`;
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
