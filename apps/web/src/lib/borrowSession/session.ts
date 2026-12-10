import { drawFee } from "@kasor/sdk";
import { address } from "@solana/kit";
import type { LimitsRead } from "../chain";
import { describeError } from "../errorWords";
import type { Reveal, Ripped } from "../flow";
import { type Carry, followUpOf, type Placed } from "../followUps/port";
import type { LoanRef } from "../loanRef";
import type { BetFigures } from "../predictRun";
import { createRunCore, type Run } from "../runCore";
import type { FollowUpKind, TicketChoice } from "../ticketChoice";
import { type FailedWords, WAIT_STEPS, type WaitProgress, type WaitStep } from "../wait";
import type { AppWallet } from "../wallet/types";
import type { BorrowPorts } from "./ports";
import type { RunHooks } from "./run";
import { BorrowStop, type StopWhy } from "./stop";

/** The Borrow's own steps, loaded on the first press: opening a Card's screen only reads. */
const steps = () => import("./run");

/** The borrow a Player chose, and what it will owe. */
export type About = { choice: TicketChoice; owed: bigint };

/** Where the Player lands when the session lets go of the screen. */
export type Landing =
  | { to: "ticket"; freshTerms?: true }
  | { to: "card"; recheck?: true; reload?: true }
  | { to: "loan"; exit?: "repay" | "giveup" }
  | { to: "split"; split: string }
  /** The Card a pack paid for by the Loan delivered: the Player lands on it, as after any rip. */
  | { to: "ripped"; ripped: Ripped };

export type BorrowState =
  | { at: "reading" }
  | { at: "idle"; deposited: boolean }
  | { at: "running"; about: About; step: WaitStep; wallet: boolean; freshPriceAt?: number }
  | { at: "asking"; about: About; step: WaitStep; figures: BetFigures }
  | {
      at: "stopped";
      about: About;
      step: WaitStep;
      borrowed: boolean;
      /** The Card is in its Custody and nothing was borrowed against it. */
      held: boolean;
      why: Exclude<StopWhy, "cancelled">;
      message: string;
      words?: FailedWords;
      again: boolean;
      freshPriceAt?: number;
    }
  | { at: "unconfirmed"; about: About }
  | { at: "done"; about: About; result: Placed }
  | { at: "gone"; to: Landing; deposited: boolean; note?: { message: string; cannotBorrow: boolean } };

/** What the screen can ask for. A move the state does not offer is ignored. */
export type Move =
  | { borrow: TicketChoice; limits: LimitsRead; reveal: Reveal }
  | "again"
  | "yes"
  | "no"
  | "leave"
  | { leave: "repay" | "giveup" };

export type BorrowSession = {
  readonly state: BorrowState;
  watch: (listener: () => void) => () => void;
  act: (move: Move) => void;
  /** The wallet now connected. A different account ends a run in flight: nothing more is signed. */
  account: (wallet: AppWallet | undefined) => void;
  /** Something outside the session changed the Loan (the Card was returned): read it again while nothing runs. */
  refresh: () => void;
  /** The screen is gone: a run in flight ends as if left. */
  close: () => void;
};

export const SEAT_STEP_MS = 1_500;
const LOAN_READS = 3;
const LOAN_READ_GAP_MS = 1_000;

type Request = { choice: TicketChoice; limits: LimitsRead; reveal: Reveal };
type Landed = { ref: LoanRef; choice: TicketChoice; reveal: Reveal };

/** Stops that running the same borrow again cannot get past. */
const NO_CONTINUE = new Set<StopWhy>(["cannot-borrow", "seat-gone", "bet-moved", "already-borrowed"]);

const order = (step: WaitStep) => WAIT_STEPS.indexOf(step);

/**
 * One Borrow, for one Card, from the ticket's press to where the Player lands. It yields a state and takes five moves,
 * and decides itself what "again" means and where "leave" lands, from what the chain holds. Resume is never passed in:
 * it reads the Loan. Nothing throws to the screen.
 */
export function openBorrowSession(
  cardAddress: string,
  ports: BorrowPorts,
  wallet?: AppWallet,
): BorrowSession {
  const core = createRunCore();
  const listeners = new Set<() => void>();
  const card = address(cardAddress);
  let state: BorrowState = { at: "reading" };
  let deposited = false;
  let request: Request | undefined;
  let landed: Landed | undefined;
  let carry: unknown;
  let answer: ((yes: boolean) => void) | undefined;
  let autoRun: AbortController | undefined;
  let closed = false;

  const set = (next: BorrowState) => {
    if (closed) return;
    state = next;
    for (const listener of listeners) listener();
  };

  const read = async () => {
    for (let read = 1; ; read++) {
      try {
        const loan = await ports.card.loan(card);
        deposited = loan?.state === "deposited";
        break;
      } catch {
        if (read >= LOAN_READS) break;
        await ports.clock.sleep(LOAN_READ_GAP_MS).catch(() => undefined);
      }
    }
    if (state.at === "reading") set({ at: "idle", deposited });
  };
  void read();

  const hooksFor = (run: Run, about: About, signer: AppWallet): RunHooks => {
    const running = () => (state.at === "running" ? state : undefined);
    return {
      wallet: run.guard(signer, (on) => {
        const now = running();
        if (!on && run.current() && now) set({ ...now, wallet: false });
      }),
      signal: run.signal,
      current: run.current,
      progress: (p: WaitProgress) => {
        if (!run.current() || (state.at !== "running" && state.at !== "unconfirmed")) return;
        if (state.at === "running" && order(p.step) < order(state.step)) return;
        set({
          at: "running",
          about,
          step: p.step,
          wallet: p.approving,
          ...(p.freshPriceAt !== undefined ? { freshPriceAt: p.freshPriceAt } : {}),
        });
      },
      confirm: (figures) =>
        new Promise<boolean>((resolve) => {
          if (!run.current()) return resolve(false);
          const step = state.at === "running" ? state.step : "secure";
          set({ at: "asking", about, step, figures });
          answer = (yes) => {
            answer = undefined;
            if (run.current()) set({ at: "running", about, step, wallet: false });
            resolve(yes);
          };
        }),
      deposited: () => {
        deposited = true;
      },
      unconfirmed: () => {
        if (run.current()) set({ at: "unconfirmed", about });
      },
    };
  };

  const stepNow = (): WaitStep =>
    state.at === "running" || state.at === "asking" || state.at === "stopped"
      ? state.step
      : state.at === "unconfirmed"
        ? "borrow"
        : "secure";

  const land = (to: Landing, note?: { message: string; cannotBorrow: boolean }) =>
    set({ at: "gone", to, deposited, ...(note ? { note } : {}) });

  // The Draw landed and the follow-up did not: what was borrowed is in the wallet, and the Loan is open.
  const notPlaced = (about: About, message: string, again: boolean, words?: FailedWords) =>
    set({
      at: "stopped",
      about,
      step: "place",
      borrowed: true,
      held: false,
      why: "failed",
      message,
      ...(words ? { words } : {}),
      again,
    });

  const follow = async (run: Run, hooks: RunHooks, about: About, after: Landed, again?: unknown) => {
    landed = after;
    const { placeAfter } = await steps();
    const out = await placeAfter(ports, after.reveal, after, hooks, again as Carry<FollowUpKind>);
    if (!run.current()) return;
    if (!out.ok) {
      carry = out.again;
      return notPlaced(about, out.message, out.again !== undefined, out.words);
    }
    const placed: Placed = out.placed;
    if (placed.split) {
      hooks.progress({ step: "place", approving: false });
      await ports.clock.sleep(SEAT_STEP_MS, run.signal);
      if (run.current()) land({ to: "split", split: placed.split });
      return;
    }
    if (placed.ripped) {
      land({ to: "ripped", ripped: placed.ripped });
      return;
    }
    set({ at: "done", about, result: placed });
  };

  const stop = (e: unknown, about: About, retried: boolean) => {
    const step = stepNow();
    const why: StopWhy = e instanceof BorrowStop ? e.why : "failed";
    const message = e instanceof BorrowStop ? e.message : describeError(e);
    if (why === "cancelled") return leaveTo();
    const freshPriceAt =
      why === "price-spent" && !retried && e instanceof BorrowStop ? e.freshPriceAt : undefined;
    set({
      at: "stopped",
      about,
      step,
      borrowed: false,
      held: deposited && !landed && why !== "already-borrowed",
      why,
      message,
      again: deposited && !NO_CONTINUE.has(why),
      ...(freshPriceAt !== undefined ? { freshPriceAt } : {}),
    });
    if (freshPriceAt !== undefined && deposited) runAgainAt(freshPriceAt);
  };

  // The one automatic run after a spent Quote, when the fresh one is ready. A second spent Quote waits for "again".
  const runAgainAt = (at: number) => {
    const timer = new AbortController();
    autoRun = timer;
    const waiting = state;
    ports.clock.sleep(Math.max(0, at - ports.clock.now()), timer.signal).then(
      () => {
        if (state === waiting && request) begin(request, true);
      },
      () => undefined,
    );
  };

  const cancelAutoRun = () => {
    autoRun?.abort();
    autoRun = undefined;
  };

  const begin = (next: Request, retried: boolean) => {
    const signer = wallet;
    if (!signer) return;
    cancelAutoRun();
    request = next;
    landed = undefined;
    carry = undefined;
    const { choice, limits } = next;
    const about: About = { choice, owed: choice.principal + drawFee(choice.principal, limits.limits.feeBps) };
    set({ at: "running", about, step: deposited ? "borrow" : "secure", wallet: false });
    void core.begin(
      async (run) => {
        const hooks = hooksFor(run, about, signer);
        try {
          const { drawFor } = await steps();
          const after = await drawFor(ports, next.reveal, next, deposited, hooks);
          await follow(run, hooks, about, { ...after, reveal: next.reveal });
        } catch (e) {
          if (run.current()) stop(e, about, retried);
        }
      },
      { account: signer.address },
    );
  };

  const tryAgain = (about: About) => {
    const after = landed;
    const signer = wallet;
    if (!after || !signer) return;
    void core.begin(
      async (run) => {
        set({ at: "running", about, step: "place", wallet: false });
        const hooks = hooksFor(run, about, signer);
        try {
          const followUp = followUpOf(await ports.followUps(), after.choice);
          if (!followUp.ownMoney) {
            const loan = await ports.card.loan(card).catch(() => undefined);
            if (loan?.state !== "drawn" || loan.loanNumber !== after.ref.loanNumber) {
              deposited = loan?.state === "deposited";
              if (run.current()) land({ to: "card", reload: true });
              return;
            }
          }
          await follow(run, hooks, about, after, carry as never);
        } catch (e) {
          if (run.current()) notPlaced(about, describeError(e), false);
        }
      },
      { account: signer.address },
    );
  };

  // Where a Player lands when the session lets go, from what the chain holds: the ticket before the Deposit, the Card
  // after it, the Loan once the Draw has landed.
  const leaveTo = (exit?: "repay" | "giveup") => {
    const s = state;
    const paidOut =
      s.at === "done" ||
      (s.at === "stopped" && s.borrowed) ||
      ((s.at === "running" || s.at === "asking") && s.step === "place");
    const note =
      s.at === "stopped" && !s.borrowed
        ? { message: s.message, cannotBorrow: s.why === "cannot-borrow" }
        : undefined;
    // Back while a fresh price is awaited before the Deposit leaves the Player on the Card, as it always has.
    const waitingBeforeDeposit = s.at === "running" && s.freshPriceAt !== undefined && !deposited;
    const to: Landing =
      s.at === "unconfirmed"
        ? { to: "card", recheck: true }
        : paidOut
          ? { to: "loan", ...(exit ? { exit } : {}) }
          : deposited || note?.cannotBorrow || waitingBeforeDeposit
            ? { to: "card" }
            : { to: "ticket" };
    land(to, note);
  };

  const end = (ending: () => void) => {
    cancelAutoRun();
    answer?.(false);
    ending();
  };

  return {
    get state() {
      return state;
    },
    watch(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    act(move) {
      const s = state;
      if (typeof move === "object" && "borrow" in move) {
        if (s.at === "idle" || s.at === "gone")
          begin({ choice: move.borrow, limits: move.limits, reveal: move.reveal }, false);
        return;
      }
      if (move === "yes" || move === "no") {
        if (s.at === "asking") answer?.(move === "yes");
        return;
      }
      if (move === "again") {
        if (s.at !== "stopped" || !s.again) return;
        if (s.borrowed) return tryAgain(s.about);
        if (s.why === "new-terms")
          return set({ at: "gone", to: { to: "ticket", freshTerms: true }, deposited });
        if (request) begin(request, false);
        return;
      }
      if (s.at === "reading" || s.at === "idle" || s.at === "gone") return;
      // A question on screen is answered no: the run goes on to where a no leads.
      if (s.at === "asking") return answer?.(false);
      const exit = typeof move === "object" ? move.leave : undefined;
      end(() => {
        core.leave();
        leaveTo(exit);
      });
    },
    account(next) {
      const changed = next?.address !== wallet?.address;
      wallet = next;
      if (!changed) return;
      // The Borrow on screen is the old account's: let go of it, wherever it stands.
      if (state.at !== "reading" && state.at !== "idle" && state.at !== "gone") {
        end(() => {
          core.account(next?.address);
          leaveTo();
        });
      }
    },
    refresh() {
      if (state.at !== "idle" && state.at !== "gone") return;
      set({ at: "reading" });
      void read();
    },
    close() {
      end(() => core.leave());
      closed = true;
      listeners.clear();
    },
  };
}
