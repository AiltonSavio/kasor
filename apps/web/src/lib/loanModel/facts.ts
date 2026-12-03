import type { Network } from "../config";
import type { LoanExit } from "../exit";
import type { LoanRef } from "../loanRef";
import type { OpenLoan } from "../loans";
import type { CardInfo } from "../useYours";
import type { Looked, VenueCtx, VenueKey } from "./venue";
import { venueOf } from "./venues";

/**
 * One thing read from outside: unknown until a read answers; a failed read keeps what was known.
 * `at` is when the read that gave the value was asked (it orders answers); `heard` is when the last
 * answer, value or failure, came back (cadences that wait for an answer count from it).
 */
export type Fact<T> =
  | { known: false; failures: number; failedAt?: number; heard?: number }
  | { known: true; value: T; at: number; failures: number; failedAt?: number; heard?: number };

export type ExitIntent = "repay" | "giveup";

/** An Exit that finished on this screen: its receipt takes over. */
export type EndedHere =
  | { kind: "returned"; repaid: bigint; fee: bigint; signature?: string }
  | { kind: "sold"; price: bigint; received: bigint; signature?: string };

export type VenueState = { key: VenueKey; stored: unknown; facts: unknown; looked: Looked };

export type Snapshot = {
  card: string;
  viewer?: string;
  network: Network;
  /** ms: the clock, or the latest observation if later. */
  now: number;
  tickedAt?: number;
  /** A Draw landed on this screen: reads that do not show it drawn are counted, not believed. */
  catchUp?: { lagged: number };
  /** An Exit chosen before the Loan was read; `done` once it has been started. */
  intent?: { exit: ExitIntent; done: boolean };
  loan: Fact<OpenLoan | null>;
  /** The Loan was read gone while open: the Card is read again before the screen says so. */
  closing?: { at: number; was: OpenLoan };
  /** When this screen learnt the Loan is closed. */
  closedAt?: number;
  info: Fact<CardInfo>;
  claim: Fact<bigint>;
  usdc: Fact<bigint>;
  lastExit: Fact<LoanExit | undefined>;
  /** The Position recalled from this browser's storage, for which Loan read, and whether storage changed since. */
  stored?: { for: string; ref?: LoanRef; venue: VenueState; stale?: boolean };
  ended?: EndedHere;
  collected?: { amount: bigint; signature: string };
};

export type CoreReader = "clock" | "loan" | "info" | "claim" | "usdc" | "lastExit" | "stored";
export type ReaderKey = CoreReader | `venue:${string}`;

/** Readers that read this browser only: run at once, before subscribers hear of the change. */
export const isLocal = (reader: ReaderKey): reader is "clock" | "stored" =>
  reader === "clock" || reader === "stored";
export const lookOf = (reader: ReaderKey): string | undefined =>
  reader.startsWith("venue:") ? reader.slice("venue:".length) : undefined;

/** `heard`: when the answer came back, if later than `at` (the runner sets it). */
export type Observation = { heard?: number } & (
  | { of: "clock"; at: number }
  | { of: "loan"; at: number; value: OpenLoan | null }
  | { of: "info"; at: number; value: CardInfo }
  | { of: "claim"; at: number; value: bigint }
  | { of: "usdc"; at: number; value: bigint }
  | { of: "lastExit"; at: number; value: LoanExit | undefined }
  | { of: "stored"; at: number; for: string; ref?: LoanRef; venue: { key: VenueKey; stored: unknown } }
  | { of: "venue"; at: number; look: string; value: unknown }
  | { of: "failed"; at: number; reader: ReaderKey }
  /** Pressed on the unread screen (an Exit), or started (none). */
  | { of: "intent"; at: number; exit?: ExitIntent }
  /** An Exit on this screen was confirmed: the Venue closes what it follows. */
  | { of: "loanEnded"; at: number }
  | { of: "ended"; at: number; ended: EndedHere }
  | { of: "collected"; at: number; amount: bigint; signature: string }
);

/** A write the runner applies to storage after a fold. */
export type Write =
  | { kind: "venue"; key: VenueKey; stored: unknown }
  | { kind: "soldFromExit"; viewer: string; card: string; info: CardInfo; exit: LoanExit | undefined };

const NEVER = { known: false, failures: 0 } as const;

export function initial(input: {
  card: string;
  viewer?: string;
  network: Network;
  now: number;
  catchUp?: boolean;
  intent?: ExitIntent;
}): Snapshot {
  return {
    card: input.card,
    viewer: input.viewer,
    network: input.network,
    now: input.now,
    ...(input.catchUp ? { catchUp: { lagged: 0 } } : {}),
    ...(input.intent ? { intent: { exit: input.intent, done: false } } : {}),
    loan: NEVER,
    info: NEVER,
    claim: NEVER,
    usdc: NEVER,
    lastExit: NEVER,
  };
}

/** When the last read that answered (value or failure) was asked. */
export const askedAt = (f: Fact<unknown>): number | undefined =>
  f.known ? Math.max(f.at, f.failedAt ?? -1) : f.failedAt;

/** When the last answer (value or failure) came back. */
export const heardAt = (f: Fact<unknown>): number | undefined => f.heard ?? askedAt(f);

function learn<T>(fact: Fact<T>, value: T, at: number, heard: number): Fact<T> | undefined {
  if (fact.known && at < fact.at) return undefined;
  return { known: true, value, at, failures: 0, heard };
}

function fail<T>(fact: Fact<T>, at: number, heard: number): Fact<T> {
  if (fact.known && at < fact.at) return fact;
  return { ...fact, failures: fact.failures + 1, failedAt: at, heard };
}

/** The Loan as the screen shows it: still open while a closing is being confirmed. */
export function shownLoan(s: Snapshot): OpenLoan | null | undefined {
  if (s.closing) return s.closing.was;
  return s.loan.known ? s.loan.value : undefined;
}

export function venueCtx(s: Snapshot): VenueCtx {
  const loan = shownLoan(s);
  return {
    now: s.now,
    ref: s.stored?.ref,
    loan: loan?.state === "drawn" ? loan : null,
    closedAt: s.closedAt,
    viewer: s.viewer,
    isPlayer: s.viewer !== undefined && loan?.player === s.viewer,
  };
}

/** Fold one observation into the snapshot. Pure: an observation older than the fact it would replace is dropped. */
export function absorb(s0: Snapshot, o: Observation): { snapshot: Snapshot; writes: Write[] } {
  const heard = o.heard ?? o.at;
  const s: Snapshot = { ...s0, now: Math.max(s0.now, heard) };
  const writes: Write[] = [];
  const venueWrite = (v: VenueState) => writes.push({ kind: "venue", key: v.key, stored: v.stored });
  switch (o.of) {
    case "clock":
      s.tickedAt = o.at;
      break;
    case "loan": {
      const loan = learn(s.loan, o.value, o.at, heard);
      if (!loan) break;
      const was = shownLoan(s);
      s.loan = loan;
      if (s.catchUp) s.catchUp = o.value?.state === "drawn" ? undefined : { lagged: s.catchUp.lagged + 1 };
      if (o.value === null && s.closedAt === undefined) {
        s.closedAt = o.at;
        if (was?.state === "drawn" && !s.ended) s.closing = { at: o.at, was };
      }
      break;
    }
    case "info": {
      const info = learn(s.info, o.value, o.at, heard);
      if (info) s.info = info;
      if (s.closing && o.at >= s.closing.at) s.closing = undefined;
      break;
    }
    case "claim":
      s.claim = learn(s.claim, o.value, o.at, heard) ?? s.claim;
      break;
    case "usdc":
      s.usdc = learn(s.usdc, o.value, o.at, heard) ?? s.usdc;
      break;
    case "lastExit": {
      const exit = learn(s.lastExit, o.value, o.at, heard);
      if (!exit) break;
      s.lastExit = exit;
      if (s.viewer && s.info.known)
        writes.push({
          kind: "soldFromExit",
          viewer: s.viewer,
          card: s.card,
          info: s.info.value,
          exit: o.value,
        });
      break;
    }
    case "stored": {
      const same = s.stored?.venue.key === o.venue.key;
      const venue = venueOf(o.venue.key);
      s.stored = {
        for: o.for,
        ref: o.ref,
        venue: {
          key: o.venue.key,
          stored: o.venue.stored,
          facts: same ? s.stored?.venue.facts : venue.start(o.venue.stored),
          looked: same ? (s.stored?.venue.looked ?? {}) : {},
        },
      };
      break;
    }
    case "venue": {
      if (!s.stored) break;
      const v = s.stored.venue;
      const out = venueOf(v.key).absorb(v.stored, v.facts, o.look, o.value, o.at, venueCtx(s));
      const next = {
        ...v,
        stored: out.stored,
        facts: out.facts,
        looked: { ...v.looked, [o.look]: { at: o.at, heard, failed: false } },
      };
      s.stored = { ...s.stored, venue: next, ...(out.recall ? { stale: true } : {}) };
      if (out.save) venueWrite(next);
      break;
    }
    case "failed": {
      const look = lookOf(o.reader);
      if (look !== undefined) {
        if (!s.stored) break;
        const v = s.stored.venue;
        s.stored = {
          ...s.stored,
          venue: { ...v, looked: { ...v.looked, [look]: { at: o.at, heard, failed: true } } },
        };
      } else if (!isLocal(o.reader)) {
        const key = o.reader as Exclude<CoreReader, "clock" | "stored">;
        s[key] = fail(s[key] as Fact<unknown>, o.at, heard) as never;
        if (key === "info" && s.closing && o.at >= s.closing.at) s.closing = undefined;
      }
      break;
    }
    case "intent":
      s.intent = o.exit ? { exit: o.exit, done: false } : s.intent && { ...s.intent, done: true };
      break;
    case "loanEnded": {
      const v = s.stored?.venue;
      const out = v && venueOf(v.key).ended?.(v.stored, v.facts, o.at);
      if (v && out && s.stored) {
        const next = { ...v, stored: out.stored, facts: out.facts };
        s.stored = { ...s.stored, venue: next };
        if (out.save) venueWrite(next);
      }
      break;
    }
    case "ended":
      s.ended = o.ended;
      s.loan = { known: true, value: null, at: o.at, failures: 0 };
      s.closing = undefined;
      s.closedAt ??= o.at;
      break;
    case "collected":
      s.collected = { amount: o.amount, signature: o.signature };
      s.claim = { known: true, value: 0n, at: o.at, failures: 0 };
      break;
  }
  return { snapshot: s, writes };
}

/** Fold observations in order; writes are dropped. For tests and fixtures. */
export const fold = (s: Snapshot, observations: readonly Observation[]): Snapshot =>
  observations.reduce((acc, o) => absorb(acc, o).snapshot, s);
