import { limitMessage } from "../limiter";
import { type Refusal, refusal } from "./refusal";
import type { AppSession, IssueContext } from "./store";

const MINUTE = 60_000;
const COOLDOWN = 20_000;
type Build = { session: string; at: number };
type Failure = { until: number; reason: Refusal };

// One origin owns the checkout file. These short-lived provider limits have no settlement role.
export function issueBudget(now: () => number) {
  const byApp = new Map<string, Build[]>();
  const failures = new Map<string, Failure>();
  const limit = (first: Build, at: number, code: string) =>
    refusal(429, code, limitMessage(Math.ceil((first.at + MINUTE - at) / 1000)));
  return {
    key(s: AppSession, choice: string, context?: IssueContext) {
      return JSON.stringify([s.id, choice, context]);
    },
    previous(key: string) {
      const saved = failures.get(key);
      if (saved && saved.until > now()) return saved.reason;
    },
    failed(key: string, reason: Refusal) {
      const at = now();
      for (const [id, failure] of failures) if (failure.until <= at) failures.delete(id);
      failures.set(key, { until: at + COOLDOWN, reason });
    },
    start(s: AppSession) {
      const at = now();
      const recent = (byApp.get(s.app) ?? []).filter((b) => b.at > at - MINUTE);
      const own = recent.filter((b) => b.session === s.id);
      if (own.length >= 4) return limit(own[0], at, "SESSION_ISSUE_LIMIT");
      if (recent.length >= 20) return limit(recent[0], at, "APP_ISSUE_LIMIT");
      byApp.set(s.app, [...recent, { session: s.id, at }]);
    },
  };
}
