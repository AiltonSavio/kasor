import { behind } from "./catchUp";
import { askedAt, type Fact, type ReaderKey, type Snapshot, shownLoan, venueCtx } from "./facts";
import { NOW } from "./venue";
import { venueOf } from "./venues";

/** Today's limit: up to eight reads that lag behind a Draw, 1.5 s apart, before one is believed. */
export const CATCH_UP_READS = 8;
export const CATCH_UP_EVERY_MS = 1_500;
export const CLOCK_EVERY_MS = 1_000;

/** A Loan read that failed is asked again soon, then every 15 seconds. */
export function loanReadRetryMs(failures: number): number {
  return Math.min(15_000, 2000 * 2 ** failures);
}

/** An open Loan is read again often from half a minute before its Deadline to ten minutes after. */
export function loanPollDelayMs(deadline: bigint, nowSeconds: bigint): number {
  const near = nowSeconds >= deadline - 30n && nowSeconds <= deadline + 600n;
  return near ? 1_500 : 10_000;
}

/** The read lags behind a Draw this screen saw land, and today's limit allows waiting for it. */
export function isBehind(s: Snapshot): boolean {
  if (!s.catchUp || !s.loan.known || s.catchUp.lagged > CATCH_UP_READS) return false;
  return behind({ borrow: {} }, { loan: s.loan.value });
}

/** Which Loan read the recalled Position must match. */
export function storedFor(s: Snapshot): string | undefined {
  const loan = shownLoan(s);
  if (loan === null) return "closed";
  return loan?.state === "drawn" ? `loan:${loan.loanNumber}` : undefined;
}

const retry = (f: Fact<unknown>) =>
  f.failedAt === undefined ? NOW : f.failedAt + loanReadRetryMs(Math.max(0, f.failures - 1));

const staleSince = (f: Fact<unknown>, since: number | undefined) => {
  const asked = askedAt(f);
  return asked === undefined || (since !== undefined && asked < since);
};

/** When each reader is next due (ms). A reader absent from the answer is not due at all. */
export function due(s: Snapshot): Partial<Record<ReaderKey, number>> {
  const out: Partial<Record<ReaderKey, number>> = {};
  out.clock = s.tickedAt === undefined ? NOW : s.tickedAt + CLOCK_EVERY_MS;

  const loan = shownLoan(s);
  const live = loan?.state === "drawn" ? loan : undefined;
  const closed = loan === null;
  if (!s.loan.known) out.loan = retry(s.loan);
  else if (isBehind(s))
    out.loan = s.loan.failures > 0 ? retry(s.loan) : (askedAt(s.loan) ?? NOW) + CATCH_UP_EVERY_MS;
  else if (live && !s.closing)
    out.loan = (askedAt(s.loan) ?? NOW) + loanPollDelayMs(live.deadline, BigInt(Math.floor(s.now / 1000)));

  if (!s.info.known) out.info = retry(s.info);
  else if (s.closing && staleSince(s.info, s.closing.at)) out.info = NOW;

  const settled = s.closing ? undefined : s.closedAt;
  if (s.viewer && staleSince(s.claim, settled)) out.claim = NOW;
  if (s.network === "mainnet" && live && s.viewer === live.player && askedAt(s.usdc) === undefined)
    out.usdc = NOW;
  if (closed && s.info.known && staleSince(s.lastExit, s.closedAt)) out.lastExit = NOW;

  const want = storedFor(s);
  if (want !== undefined && (s.stored?.for !== want || s.stored.stale)) out.stored = NOW;
  else if (s.stored) {
    const v = s.stored.venue;
    const looks = venueOf(v.key).due(v.stored, v.facts, v.looked, venueCtx(s));
    for (const [look, at] of Object.entries(looks)) if (at !== undefined) out[`venue:${look}`] = at;
  }
  return out;
}
