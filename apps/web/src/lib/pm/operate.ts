import { buildTitle, closesAt, parseTitle, type Template } from "./rules";

/** What the program takes for a market's lifetime, less the few seconds creation needs to land. */
const MIN_SECS = 43260;
const MAX_SECS = 172740;

/**
 * `qaMinutes` opens a short market to test settling: only for data that is already complete, so its answer cannot move.
 * The program takes a market of 10 minutes or more (it refuses 5).
 */
export function planCreate(t: Template, now: number, opts: { qaMinutes?: number } = {}) {
  if (opts.qaMinutes !== undefined) {
    if (closesAt(t) > now) throw new Error("A QA market needs data that is already complete.");
    if (!(opts.qaMinutes >= 10)) throw new Error("A QA market lasts at least 10 minutes.");
    return { title: buildTitle(t), durationSecs: Math.round(opts.qaMinutes * 60) };
  }
  const durationSecs = closesAt(t) - now;
  if (durationSecs < MIN_SECS || durationSecs > MAX_SECS)
    throw new Error(
      `The data is complete in ${(durationSecs / 3600).toFixed(1)} hours; a market lasts 12 to 48 hours.`,
    );
  return { title: buildTitle(t), durationSecs };
}

type Settled = { title: string; end: number; winner: number };
export type ResolvePlan =
  | { action: "resolve"; template: Template }
  | { action: "wait" | "skip" | "manual" | "refuse"; reason: string };

export function planResolve(m: Settled, now: number): ResolvePlan {
  if (m.winner !== 0) return { action: "skip", reason: "already settled" };
  if (now < m.end) return { action: "wait", reason: `closes in ${m.end - now} s` };
  const template = parseTitle(m.title);
  if (!template)
    return { action: "manual", reason: "no template wrote this title; settle it with --manual yes|no" };
  if (m.end < closesAt(template))
    return { action: "refuse", reason: "the market closed before the data it reads was complete" };
  return { action: "resolve", template };
}
