import { approvalLine } from "@/lib/approval";
import type { BorrowState, Move } from "@/lib/borrowSession/session";
import type { Placed } from "@/lib/followUps/port";
import { formatOwed, formatUsdc } from "@/lib/money";
import { perpResultLines } from "@/lib/perpWords";
import { type OutcomeTone, outcomeTone } from "@/lib/predict/outcome";
import { paysLine } from "@/lib/predict/question";
import { SIMULATED_RESULT_LINE } from "@/lib/simulated";
import { BORROW_STEP_WORDS, type BorrowKind, placeWords } from "@/lib/stepWords";
import type { TicketChoice } from "@/lib/ticketChoice";
import { type DotState, WAIT_STEPS, type WaitStep } from "@/lib/wait";

export type BorrowButton = { label: string; move: Move; link?: boolean; destructive?: boolean };

/** Everything the Borrow wait shows, worked out from the session's state alone. */
export type BorrowView = {
  phase: "running" | "done" | "failed";
  label: string;
  dots: DotState[];
  dotNames: string[];
  line: string;
  hint?: string;
  plate: string;
  tone: OutcomeTone;
  figures: string[];
  owedSplit?: string;
  approving: boolean;
  /** A countdown is on screen until then: the screen ticks each second. */
  freshPriceAt?: number;
  buttons: BorrowButton[];
};

/** The states the Borrow wait is drawn for; the others leave the screen to the ticket or the Card. */
export type WaitingState = Exclude<BorrowState, { at: "reading" | "idle" | "gone" }>;

export const isWaiting = (s: BorrowState): s is WaitingState =>
  s.at !== "reading" && s.at !== "idle" && s.at !== "gone";

const KIND: Record<TicketChoice["kind"], BorrowKind> = {
  seat: "seat",
  newSplit: "seat",
  perps: "trade",
  predict: "bet",
  pm: "bet",
  pack: "pack",
};

const kindOf = (choice: TicketChoice): BorrowKind => KIND[choice.kind];

function plateOf(choice: TicketChoice, amount: string): { plate: string; tone: OutcomeTone } {
  switch (choice.kind) {
    case "seat":
    case "newSplit":
      return { plate: `${choice.label} · ${amount}`, tone: "neutral" };
    case "pack":
      return { plate: `${choice.pack.name} · ${amount}`, tone: "neutral" };
    case "pm":
      return { plate: `${choice.pm.side.toUpperCase()} · ${amount}`, tone: outcomeTone(choice.pm.side) };
    case "predict": {
      const label = choice.pick.outcomeLabel ?? choice.pick.option.label;
      return { plate: `${label} · ${amount}`, tone: outcomeTone(label) };
    }
    case "perps":
      return {
        plate: `${choice.side === "long" ? "Long" : "Short"} ${choice.market} · ${choice.leverage}x · ${amount}`,
        tone: "neutral",
      };
  }
}

const BORROW_UNCONFIRMED = {
  line: "We could not confirm your borrow",
  hint: "If it went through, the money is in your wallet: your Card checks with Solana and shows what happened.",
};

const UNCONFIRMED: Record<TicketChoice["kind"], { line: string; hint: string }> = {
  perps: BORROW_UNCONFIRMED,
  predict: BORROW_UNCONFIRMED,
  pm: {
    line: "We could not confirm your borrow and bet",
    hint: "We could not confirm your borrow and bet. They may have gone through: your Card checks with Solana and shows what happened.",
  },
  seat: {
    line: "We could not confirm your borrow and seat",
    hint: "We could not confirm your borrow and seat. They may have gone through: your Card checks with Solana and shows what happened.",
  },
  newSplit: {
    line: "We could not confirm your borrow",
    hint: "We could not confirm your borrow. If it went through, the money is in your wallet: your Card checks with Solana, and the split screen takes the seat from your wallet.",
  },
  pack: BORROW_UNCONFIRMED,
};

const RETRY: Partial<Record<TicketChoice["kind"], string>> = {
  predict: "Try the bet again",
  perps: "Try the trade again",
  newSplit: "Open the split again",
  pack: "Rip the pack again",
};

export const HELD_FACTS = "Your Card is held for you and you owe nothing.";

/** What a Player whose Card is held reads under every failure: where the Card is, what is owed and what to press. */
const HELD_PRESS = {
  continue: "Press Continue to try again, or Back to see your Card, where you can take it back.",
  back: "Press Back to see your Card, where you can choose again or take it back.",
  takeBack: "Press Back to see your Card, where you can take it back.",
};

/** A message that already says what Continue does is followed by Back alone. */
const heldPress = (message: string, again: boolean) =>
  !again ? HELD_PRESS.back : message.includes("Continue") ? HELD_PRESS.takeBack : HELD_PRESS.continue;

export const secondsUntil = (at: number, now: number): number => Math.max(0, Math.ceil((at - now) / 1000));

function dotsAt(step: WaitStep, now: "now" | "failed"): DotState[] {
  const at = WAIT_STEPS.indexOf(step);
  return WAIT_STEPS.map((_, i) => (i < at ? "done" : i > at ? "todo" : now));
}

export function resultFigures(result: Placed, now: number): string[] {
  if (result.trade?.entryPrice !== undefined) return perpResultLines(result.trade);
  const b = result.bet;
  if (!b || b.kind === "failed") return [];
  const pays = b.kind === "order" ? b.contractsMicro : b.bet.contractsMicro;
  const waiting = b.kind === "stand-in" && b.bet.fillsAt > BigInt(Math.floor(now / 1000));
  return [
    ...(pays ? [paysLine(b.label, formatUsdc(pays))] : []),
    ...(waiting ? ["Waiting for the order to fill"] : []),
    ...(b.kind === "stand-in" ? [SIMULATED_RESULT_LINE] : []),
  ];
}

/** The Borrow wait's words, dots and buttons for one state: a pure function, so a fixture screen is a state literal. */
export function borrowWords(s: WaitingState, ctx: { walletName: string; now: number }): BorrowView {
  const { choice, owed } = s.about;
  const amount = formatUsdc(choice.principal);
  const kind = kindOf(choice);
  const place = placeWords(kind);
  const base = {
    label: place.doing(""),
    dotNames: [BORROW_STEP_WORDS.secure.name, BORROW_STEP_WORDS.borrow.name, place.name],
    ...plateOf(choice, amount),
    figures: [] as string[],
    approving: false,
  };
  const leave = (label: string, link = false): BorrowButton => ({ label, move: "leave", link });
  switch (s.at) {
    case "running":
    case "asking": {
      const approving = s.at === "running" && s.wallet;
      const freshPriceAt = s.at === "running" ? s.freshPriceAt : undefined;
      const doing =
        s.step === "secure"
          ? BORROW_STEP_WORDS.secure.doing(amount)
          : s.step === "borrow"
            ? BORROW_STEP_WORDS.borrow.doing(amount)
            : place.doing(amount);
      return {
        ...base,
        phase: "running",
        dots: dotsAt(s.step, "now"),
        approving,
        ...(freshPriceAt !== undefined
          ? {
              line: "Getting a fresh price",
              hint: `Ready in ${secondsUntil(freshPriceAt, ctx.now)} s`,
              freshPriceAt,
              buttons: [leave("Back", true)],
            }
          : {
              line: doing,
              ...(approving && approvalLine(ctx.walletName) ? { hint: approvalLine(ctx.walletName) } : {}),
              buttons: [],
            }),
      };
    }
    case "done":
      return {
        ...base,
        phase: "done",
        dots: ["done", "done", "done"],
        line: place.done(amount),
        figures: resultFigures(s.result, ctx.now),
        buttons: [leave("See your Card")],
      };
    case "unconfirmed":
      return {
        ...base,
        phase: "failed",
        dots: dotsAt("borrow", "failed"),
        ...UNCONFIRMED[choice.kind],
        buttons: [leave("Back")],
      };
    case "stopped": {
      const failed = {
        ...base,
        phase: "failed" as const,
        dots: dotsAt(s.step, "failed"),
        line: place.failed,
      };
      if (s.borrowed) {
        const retry = s.again ? RETRY[choice.kind] : undefined;
        return {
          ...failed,
          ...(s.words
            ? { line: s.words.line ?? place.failed, hint: s.words.hint }
            : { hint: `The ${amount} you borrowed is in your wallet.` }),
          owedSplit: `${amount} borrowed + ${formatOwed(owed - choice.principal)} fee`,
          buttons: [
            ...(retry ? [{ label: retry, move: "again" as const }] : []),
            { label: `Repay (${formatOwed(owed)})`, move: { leave: "repay" } },
            ...(retry
              ? []
              : [{ label: "Sell Card to repay", move: { leave: "giveup" } as Move, destructive: true }]),
            leave("Not now", true),
          ],
        };
      }
      const buttons = s.again
        ? [{ label: "Continue", move: "again" as const }, leave("Back")]
        : [leave("Back")];
      if (s.freshPriceAt !== undefined) {
        return {
          ...failed,
          hint: `Collector Crypt's price offer ran out. A fresh one is ready in ${secondsUntil(s.freshPriceAt, ctx.now)} s, and we will try again then. ${HELD_FACTS} ${HELD_PRESS.takeBack}`,
          freshPriceAt: s.freshPriceAt,
          buttons,
        };
      }
      return {
        ...failed,
        hint: s.held ? `${s.message} ${HELD_FACTS} ${heldPress(s.message, s.again)}` : s.message,
        buttons,
      };
    }
  }
}
