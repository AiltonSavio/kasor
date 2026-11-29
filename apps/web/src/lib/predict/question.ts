import { outcomeTone } from "./outcome";
import type { PredictKind } from "./rule";

// The prediction ticket asks its market as a question (round 19, "B · The question"), from the event's own title.

const ROUND = /^(.+?) Up or Down\b/i;
const TIME = /(\d{1,2}(?::\d{2})?)\s?([AP]M)/gi;
const VERSUS = /\s+vs\.?\s+/i;
const LEAGUE = /^([^:]{1,24}):\s+/;

const KIND_WORD: Record<PredictKind, string> = { sports: "Game", crypto: "Crypto", round: "BTC round" };

/** The times a title names, as "9:15 AM". */
function times(title: string): string[] {
  return [...title.matchAll(TIME)].map((m) => `${m[1]} ${(m[2] ?? "").toUpperCase()}`);
}

/**
 * The question for an event's title: a round asks about its end time, a title that is already a question stays (its blank filled
 * with the chosen strike, or an ellipsis), a game asks who wins, anything else gets its question mark.
 */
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

/** The small line under the question: the series (a round) or the league or kind, and when the market closes. */
export function sublineOf(title: string, kind: PredictKind, closes: string): string {
  const round = ROUND.exec(title);
  const league = LEAGUE.exec(title)?.[1];
  const what = round ? `${round[1]} Up or Down` : (league ?? KIND_WORD[kind]);
  return `${what} · ${closes.charAt(0).toUpperCase()}${closes.slice(1)}`;
}

/** A round's window, "9:00–9:15 AM ET", when its title names a start and an end. */
export function roundWindow(title: string): string | undefined {
  if (!ROUND.test(title)) return undefined;
  const [start, end] = times(title);
  if (!start || !end) return undefined;
  const [startClock, startHalf] = start.split(" ");
  const [endClock, endHalf] = end.split(" ");
  return startHalf === endHalf ? `${startClock}–${endClock} ${endHalf} ET` : `${start}–${end} ET`;
}

/** The arrow on an answer key: up for Up and Yes, down for Down and No, none for a team. */
export function outcomeIcon(label: string): "up" | "down" | undefined {
  if (/^(up|yes)$/i.test(label)) return "up";
  if (/^(down|no)$/i.test(label)) return "down";
  return undefined;
}

/**
 * The colour of an answer key: Up and Yes are the gain green, Down and No the loss red, chosen or not, the same as the placed
 * bet's tag (`outcomeTone`) for Up and Down. A team or any other label stays neutral.
 */
export function answerTone(label: string): "profit" | "loss" | undefined {
  // A key reads exactly "Yes" or "No" (a price event); a label that merely starts with those words is a team or an outcome of its own.
  if (/^yes$/i.test(label.trim())) return "profit";
  if (/^no$/i.test(label.trim())) return "loss";
  if (/^(yes|no)\b/i.test(label.trim())) return undefined;
  const tone = outcomeTone(label);
  return tone === "neutral" ? undefined : tone;
}

/** "Pays $23.19 on Eagles": the same neutral words for a team, Up or Down, and Yes or No, so a team name never needs grammar. */
export function paysLine(label: string, payout: string, estimate = false): string {
  // Without a quote the fee is not known, so the amount is an estimate from the listed price and says so on the line.
  return estimate ? `Pays about ${payout} on ${label}, before fees` : `Pays ${payout} on ${label}`;
}
