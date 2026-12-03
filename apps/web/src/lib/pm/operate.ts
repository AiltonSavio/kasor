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
