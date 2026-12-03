import { recordSold, saleRecordFromExit, soldRecord } from "../history";
import { lastLoan, refOf } from "../loanRef";
import { derive, type LoanScreen } from "./derive";
import { due, storedFor } from "./due";
import {
  absorb,
  type CoreReader,
  type ExitIntent,
  initial,
  type Observation,
  type ReaderKey,
  type Snapshot,
  shownLoan,
  venueCtx,
  type Write,
} from "./facts";
import type { LoanPorts } from "./ports";
import { VENUES, venueOf } from "./venues";

export type LoanModel = {
  /** The screen's value; the same object until an observation changes it. */
  get(): LoanScreen;
  snapshot(): Snapshot;
  subscribe(onChange: () => void): () => void;
  /** Something learnt outside the readers: an Exit that finished, an intent pressed. */
  observe(o: Observation): void;
  /** Read now, whether due or not; resolves once the answer is folded in. */
  readNow(reader: ReaderKey): Promise<void>;
  start(): void;
  stop(): void;
};

/**
 * The only async part of the open Loan model: it asks each reader when `due` says, folds every
 * answer in with `absorb`, applies the writes, and tells subscribers.
 */
export function openLoanModel(
  input: { card: string; viewer?: string; catchUp?: boolean; intent?: ExitIntent },
  ports: LoanPorts,
): LoanModel {
  const { clock, store, network } = ports;
  let s = initial({ ...input, network, now: clock.now() });
  let screen = derive(s);
  const listeners = new Set<() => void>();
  const inFlight = new Map<ReaderKey, Promise<void>>();
  let running = false;
  let generation = 0;
  let cancelTimer: (() => void) | undefined;
  let unsubscribe: (() => void) | undefined;

  function write(w: Write) {
    if (w.kind === "venue") return venueOf(w.key).save?.(w.stored, store, network);
    const record = saleRecordFromExit({
      exit: w.exit,
      card: w.card,
      name: w.info.name,
      imageUrl: w.info.imageUrl,
      existing: soldRecord(store, w.viewer, w.card),
      at: clock.now(),
    });
    if (record) recordSold(store, w.viewer, record);
  }

  function fold(o: Observation) {
    const out = absorb(s, o);
    s = out.snapshot;
    for (const w of out.writes) write(w);
  }

  function publish() {
    screen = derive(s);
    for (const l of listeners) l();
  }

  function recall(at: number): Observation | undefined {
    const want = storedFor(s);
    if (want === undefined) return undefined;
    const loan = shownLoan(s);
    const ref = loan ? refOf(loan) : lastLoan(s.card, store);
    if (!ref) return { of: "stored", at, for: want, venue: { key: "none", stored: {} } };
    for (const venue of VENUES) {
      const stored = venue.recall(ref, store, network);
      if (stored !== undefined)
        return { of: "stored", at, for: want, ref, venue: { key: venue.key, stored } };
    }
    return undefined;
  }

  function ask(reader: ReaderKey): Promise<unknown> {
    const { card, viewer } = s;
    switch (reader as CoreReader) {
      case "loan":
        return ports.chain.loan(card);
      case "info":
        return ports.chain.card(card, viewer);
      case "claim":
        return ports.chain.claim(viewer ?? "");
      case "usdc":
        return ports.chain.usdc(viewer ?? "");
      case "lastExit":
        return ports.chain.lastExit(card, viewer);
    }
    const v = s.stored?.venue;
    const look = v && venueOf(v.key).looks[reader.slice("venue:".length)];
    if (!v || !look) return Promise.reject(new Error(`no reader ${reader}`));
    return look(
      v.stored,
      v.facts,
      { reads: ports.reads, store, network },
      { ...venueCtx(s), now: clock.now() },
    );
  }

  function run(reader: ReaderKey): Promise<void> {
    const at = clock.now();
    if (reader === "clock" || reader === "stored") {
      const o: Observation | undefined = reader === "clock" ? { of: "clock", at } : recall(at);
      if (o) fold(o);
      return Promise.resolve();
    }
    const mine = generation;
    const venue = s.stored?.venue.key;
    const answered = ask(reader).then(
      (value) => {
        if (mine !== generation) return;
        if (reader.startsWith("venue:")) {
          if (s.stored?.venue.key === venue)
            fold({ of: "venue", at, look: reader.slice("venue:".length), value });
        } else fold({ of: reader, at, value } as Observation);
      },
      () => {
        if (mine === generation) fold({ of: "failed", at, reader });
      },
    );
    const done = answered.finally(() => {
      if (inFlight.get(reader) === done) inFlight.delete(reader);
      if (mine === generation) pump();
    });
    inFlight.set(reader, done);
    return done;
  }

  function pump() {
    if (!running) return;
    cancelTimer?.();
    cancelTimer = undefined;
    let next = Number.POSITIVE_INFINITY;
    for (let pass = 0; pass < 10; pass++) {
      const now = clock.now();
      let changed = false;
      next = Number.POSITIVE_INFINITY;
      for (const [reader, when] of Object.entries(due(s)) as [ReaderKey, number][]) {
        if (inFlight.has(reader)) continue;
        if (when > now) {
          next = Math.min(next, when);
          continue;
        }
        const sync = reader === "clock" || reader === "stored";
        void run(reader);
        changed ||= sync;
      }
      if (!changed) break;
    }
    publish();
    if (Number.isFinite(next)) cancelTimer = clock.after(Math.max(0, next - clock.now()), pump);
  }

  return {
    get: () => screen,
    snapshot: () => s,
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    observe(o) {
      fold(o);
      if (running) pump();
      else publish();
    },
    readNow: (reader) => {
      const done = run(reader);
      if (reader === "clock" || reader === "stored") pump();
      return done;
    },
    start() {
      if (running) return;
      running = true;
      generation++;
      unsubscribe = store.subscribe?.(() => void (running && run("stored").then(pump)));
      pump();
    },
    stop() {
      running = false;
      generation++;
      cancelTimer?.();
      cancelTimer = undefined;
      unsubscribe?.();
      inFlight.clear();
    },
  };
}
