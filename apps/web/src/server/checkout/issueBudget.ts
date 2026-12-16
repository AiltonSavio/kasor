import { limitMessage } from "../limiter";
import type { SolInputs } from "./issueFunds";
import { type Refusal, refusal } from "./refusal";
import type { IssueContext, StoredSession } from "./store";

const MINUTE = 60_000;
const COOLDOWN = 20_000;

/**
 * Upstream builds a minute for the whole server. Jupiter's keyless API allows one address 30 requests a minute and a
 * build usually asks it twice (a quote, then the swap's instructions): 12 builds leave room for a route retried with
 * fewer accounts. A sale whose route must shrink to its last cap asks up to ten times, and then Jupiter itself turns
 * builds away until its minute passes; the Player is told it is busy. Collector Crypt's Quote and the RPC reads of a
 * build are far inside their limits at this rate.
 */
export const BUILDS_PER_MINUTE = 12;
/** Kept for the swap that finishes a sale already on the chain: a sale, with or without its swap, never takes them. */
export const KEPT_FOR_FINISHING = 4;
export const SESSION_BUILDS = 4;
/** One wallet can take a quarter of the sale slots and still finish sales that landed. */
export const WALLET_BUILDS = 2;
const WALLET_TOTAL = 6;
/** Below what sales may take, so one App never shuts every other checkout out. */
export const APP_BUILDS = 6;

type Build = { session: string; wallet: string; app?: string; finishing: boolean; at: number };
type Limit = [counted: Build[], max: number, code: string];
type Failure = { until: number; reason: Refusal | SolInputs };

/**
 * What every Checkout session may make Kasor ask Collector Crypt and Jupiter for. Only a build counts: handing back a
 * quote already issued, accepting its signed copy, sending it and following it to its end never do, so a transaction
 * on its way is never held up here. The counts live in this process, which alone serves the checkout; a restart
 * forgets at most a minute of them, and a failed build is then asked once more.
 */
export function issueBudget(now: () => number) {
  let builds: Build[] = [];
  const failures = new Map<string, Failure>();
  /** Refused until the oldest of the builds that fill `max` is a minute old. */
  const full = (counted: Build[], max: number, at: number, code: string) => {
    if (counted.length < max) return undefined;
    const freed = counted[counted.length - max];
    return refusal(429, code, limitMessage(Math.max(1, Math.ceil((freed.at + MINUTE - at) / 1000))));
  };
  return {
    key(s: StoredSession, choice: string, context?: IssueContext) {
      return JSON.stringify([s.id, choice, context]);
    },
    previous(key: string) {
      const saved = failures.get(key);
      if (saved && saved.until > now()) return saved.reason;
    },
    remember(key: string, reason: Refusal | SolInputs) {
      const at = now();
      for (const [id, failure] of failures) if (failure.until <= at) failures.delete(id);
      failures.set(key, { until: at + COOLDOWN, reason });
    },
    forget(key: string) {
      failures.delete(key);
    },
    /** Reserves one build, or says why not. A finishing build is the swap of a sale that has landed. */
    start(s: StoredSession & { wallet: string }, finishing: boolean) {
      const at = now();
      builds = builds.filter((b) => b.at > at - MINUTE);
      const app = s.kind === "app" ? s.app : undefined;
      const wallet = builds.filter((b) => b.wallet === s.wallet);
      const limits: Limit[] = [
        [builds.filter((b) => b.session === s.id), SESSION_BUILDS, "SESSION_ISSUE_LIMIT"],
        [wallet, WALLET_TOTAL, "WALLET_ISSUE_LIMIT"],
      ];
      // An App's share bounds its sales; the swap that finishes one is the kept room's to bound.
      if (!finishing) {
        limits.push([wallet.filter((b) => !b.finishing), WALLET_BUILDS, "WALLET_ISSUE_LIMIT"]);
        if (app) limits.push([builds.filter((b) => b.app === app), APP_BUILDS, "APP_ISSUE_LIMIT"]);
      }
      limits.push([
        builds,
        finishing ? BUILDS_PER_MINUTE : BUILDS_PER_MINUTE - KEPT_FOR_FINISHING,
        "QUOTES_BUSY",
      ]);
      for (const [counted, max, code] of limits) {
        const refused = full(counted, max, at, code);
        if (refused) return refused;
      }
      const slot: Build = { session: s.id, wallet: s.wallet, app, finishing, at };
      builds.push(slot);
      // Concurrent requests may share a timestamp or have reserved other slots since this one.
      return () => {
        builds = builds.filter((b) => b !== slot);
      };
    },
  };
}
