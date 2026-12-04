import lengths from "./lengths.json";
import { buildTitle, closesAt, parseTitle, type Template, templateDisplay } from "./rules";

export const RESOLVE_MARGIN_SECS = 120;
const MAX_CLOCK_SKEW_SECS = 60;

export function planCreate(t: Template, now: number, laptopNow: number, opts: { qaMinutes?: number } = {}) {
  if (Math.abs(laptopNow - now) > MAX_CLOCK_SKEW_SECS)
    throw new Error(
      `This machine's clock is ${Math.abs(laptopNow - now)} s from the chain's. Fix the clock first.`,
    );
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

type Due = { title: string; end: number; winner: number };
export type ResolvePlan =
  | { action: "resolve"; template: Template }
  | { action: "resolve-manual"; answer: "yes" | "no" }
  | { action: "wait" | "skip" | "manual" | "refuse"; reason: string };

export function planResolve(m: Due, now: number, manual?: "yes" | "no"): ResolvePlan {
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
    return { action: "manual", reason: "no template wrote this title; resolve it with --manual yes|no" };
  const readyAt = Math.max(m.end, closesAt(template)) + RESOLVE_MARGIN_SECS;
  if (now < readyAt) return { action: "wait", reason: `its data is final in ${readyAt - now} s` };
  return { action: "resolve", template };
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
