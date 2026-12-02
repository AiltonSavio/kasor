import lengths from "./lengths.json";
import { buildTitle, closesAt, parseTitle, type Template, templateDisplay } from "./rules";

/** How long after a market's data is complete the chain clock must read before the answer is signed, so every read is finalized. */
export const RESOLVE_MARGIN_SECS = 120;
/** The SDK dates a market's end by the laptop's clock, so the laptop and the chain must agree this closely. */
const MAX_CLOCK_SKEW_SECS = 60;

/**
 * `now` is the chain's clock; `laptopNow` is the clock the SDK will date the market's end by.
 * `qaMinutes` opens a short market to test resolving: only for data that is already complete, so its answer cannot move.
 * The program takes a market of 10 minutes or more (it refuses 5). The plan names the short title and category the list shows.
 */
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

/**
 * What to do with a market at the chain's time `now`. A template market resolves from its data once the chain clock is
 * `RESOLVE_MARGIN_SECS` past both its end and the moment its data is complete; before that it waits. A manual answer
 * is for a title no template wrote.
 */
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
