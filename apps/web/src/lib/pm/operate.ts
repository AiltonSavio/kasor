import { showsNeverShown } from "../playerWords";
import type { EventMarket } from "./events";
import lengths from "./lengths.json";
import type { Network, PmSide } from "./market";
import { buildTitle, closesAt, parseTitle, type Template, TITLE_BYTES, templateDisplay } from "./rules";

export const RESOLVE_MARGIN_SECS = 120;
const MAX_CLOCK_SKEW_SECS = 60;

function checkClock(now: number, laptopNow: number) {
  if (Math.abs(laptopNow - now) > MAX_CLOCK_SKEW_SECS)
    throw new Error(
      `This machine's clock is ${Math.abs(laptopNow - now)} s from the chain's. Fix the clock first.`,
    );
}

export function planCreate(t: Template, now: number, laptopNow: number, opts: { qaMinutes?: number } = {}) {
  checkClock(now, laptopNow);
  if (opts.qaMinutes !== undefined) {
    if (closesAt(t) > now) throw new Error("A QA market needs data that is already complete.");
    if (!(opts.qaMinutes >= 10)) throw new Error("A QA market lasts at least 10 minutes.");
    return {
      title: buildTitle(t),
      durationSecs: Math.round(opts.qaMinutes * 60),
      ...templateDisplay(t, now),
    };
  }
  const durationSecs = closesAt(t) - now;
  if (durationSecs < lengths.minSecs || durationSecs > lengths.templateMaxSecs)
    throw new Error(
      `The data is complete in ${(durationSecs / 3600).toFixed(1)} hours; a market lasts 12 to 24 hours.`,
    );
  return { title: buildTitle(t), durationSecs, ...templateDisplay(t, now) };
}

export type EventInput = EventMarket & { question: string; until: string };

const MAX_SHORT = 40;
const ZONED_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * A market on a dated official event, open until `until`, and the line that lists it in `events.json` once its
 * address is known. Everything is checked before the seed is spent.
 */
export function planEvent(network: Network, input: EventInput, now: number, laptopNow: number) {
  if (network !== "devnet")
    throw new Error("Event markets are devnet only: mainnet shows no markets of our own.");
  checkClock(now, laptopNow);
  const { question, until, short, rule, source, url } = input;
  if (!ZONED_TIME.test(until))
    throw new Error(
      `--until needs an ISO time with its time zone, such as 2026-12-31T00:00:00Z (got "${until}").`,
    );
  const durationSecs = Date.parse(until) / 1000 - now;
  if (durationSecs < lengths.minSecs || durationSecs > lengths.eventMaxSecs)
    throw new Error(
      `The market would last ${(durationSecs / 86400).toFixed(2)} days; an event market lasts 12 hours to 31 days.`,
    );
  if (!question.trim() || new TextEncoder().encode(question).length > TITLE_BYTES)
    throw new Error(`The question must be 1 to ${TITLE_BYTES} bytes.`);
  if (parseTitle(question))
    throw new Error("A template writes that question; open it with create volume|count.");
  if ([question, short, rule, source].some(showsNeverShown))
    throw new Error("The app never shows a word in the question, --short, --rule or --source.");
  if (!short.trim() || short.length > MAX_SHORT)
    throw new Error(`--short must be 1 to ${MAX_SHORT} characters.`);
  if (!rule.trim()) throw new Error("--rule must say how the market resolves.");
  if (!source.trim()) throw new Error("--source must name the official page.");
  if (!/^https:\/\/\S+$/.test(url)) throw new Error("--url must be the official page's https address.");
  const entry: EventMarket = { short, rule, source, url };
  return {
    title: question,
    durationSecs,
    short,
    category: "events" as const,
    tableLine: (address: string) => `${JSON.stringify(address)}: ${JSON.stringify(entry)}`,
  };
}

type Due = { title: string; end: number; winner: number };
export type ResolvePlan =
  | { action: "resolve"; template: Template }
  | { action: "resolve-manual"; answer: PmSide }
  | { action: "wait" | "skip" | "manual" | "refuse"; reason: string };

export function planResolve(m: Due, now: number, manual?: PmSide): ResolvePlan {
  if (m.winner !== 0) return { action: "skip", reason: "already resolved" };
  const template = parseTitle(m.title);
  if (manual) {
    if (template)
      return {
        action: "refuse",
        reason:
          "a template wrote this title, so it resolves from its data; --manual is only for other titles",
      };
    return now < m.end
      ? { action: "wait", reason: `closes in ${m.end - now} s` }
      : { action: "resolve-manual", answer: manual };
  }
  if (!template)
    return {
      action: "manual",
      reason:
        'no template wrote this title; resolve it with --manual yes|no --evidence "<https url> <what it shows>"',
    };
  const readyAt = Math.max(m.end, closesAt(template)) + RESOLVE_MARGIN_SECS;
  if (now < readyAt) return { action: "wait", reason: `its data is final in ${readyAt - now} s` };
  return { action: "resolve", template };
}

const EVIDENCE = /^https:\/\/\S+\s+\S/;

/** A market answered by hand: the operator names the official page and what it shows, kept in the output. */
export function manualResolution(answer: PmSide, evidence: string | undefined) {
  if (!evidence || !EVIDENCE.test(evidence.trim()))
    throw new Error('--manual needs --evidence "<https url> <what it shows>".');
  return {
    answer,
    lines: ["MANUAL answer given by the operator from the official page.", `Evidence: ${evidence.trim()}`],
  };
}

export type DayStats = { day: string; count: number; volumeUsd: number };

// Used when no recent day sold a pack, as on a quiet devnet.
export const FALLBACK_THRESHOLD = { volume: 100, count: 5 } as const;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function threshold(kind: Template["kind"], history: DayStats[]): number {
  const m = history.length ? median(history.map((d) => (kind === "count" ? d.count : d.volumeUsd))) : 0;
  return m >= 1 ? Math.max(1, Number(m.toPrecision(2))) : FALLBACK_THRESHOLD[kind];
}

/**
 * Today's markets (UTC day of the chain clock): one per template that has none yet, at the median of the recent
 * days. A market lasts 12 to 24 hours, so today's cannot open before 00:00 or after 12:00 UTC (`planCreate`).
 */
export function planDaily(now: number, existingTitles: string[], history: DayStats[]) {
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  const haveToday = new Set(
    existingTitles.flatMap((title) => {
      const t = parseTitle(title);
      return t && t.day === day ? [t.kind] : [];
    }),
  );
  const creates: Template[] = [];
  const skips: string[] = [];
  for (const kind of ["volume", "count"] as const) {
    const template: Template = { kind, day, threshold: threshold(kind, history) };
    const secs = closesAt(template) - now;
    if (haveToday.has(kind)) skips.push(`${kind}: ${day} already has a market`);
    else if (secs < lengths.minSecs || secs > lengths.templateMaxSecs)
      skips.push(
        `${kind}: ${day}'s market would last ${(secs / 3600).toFixed(1)} hours, and a market lasts 12 to 24`,
      );
    else creates.push(template);
  }
  return { creates, skips };
}
