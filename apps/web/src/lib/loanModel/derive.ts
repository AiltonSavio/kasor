import type { CardInfo } from "../cardInfo";
import type { LoanExit } from "../exit";
import type { LoanRef } from "../loanRef";
import type { OpenLoan } from "../loans";
import { repayPlan } from "../repayPlan";
import { isBehind, storedFor } from "./due";
import { type ExitIntent, type Snapshot, shownLoan, venueCtx } from "./facts";
import { type Offer, playerOffer, type VenueView } from "./venue";
import { venueOf } from "./venues";

type ExitOf<K extends LoanExit["kind"]> = Extract<LoanExit, { kind: K }>;

/** How a Loan found closed ended, one case each. */
export type ClosedHow =
  | { kind: "sold"; exit: ExitOf<"settled">; by: "player" | "bot" }
  | { kind: "sold-unread" }
  | { kind: "repaid"; exit: ExitOf<"reclaimed"> }
  | { kind: "returned-free"; exit: ExitOf<"reclaimed"> }
  | { kind: "forfeited"; exit: ExitOf<"forfeited"> }
  | { kind: "lost"; exit: ExitOf<"lost"> }
  | { kind: "back" }
  | { kind: "none" };

export function closedHow(input: {
  mine: boolean;
  hadPosition: boolean;
  exit: LoanExit | undefined;
  exitRead: boolean;
}): ClosedHow {
  const { mine, exit, exitRead } = input;
  const leftWithoutSale = exit?.kind === "forfeited" || exit?.kind === "lost";
  const sold = !mine && !leftWithoutSale && (input.hadPosition || exit?.kind === "settled");
  if (sold && exitRead && exit?.kind === "settled")
    return { kind: "sold", exit, by: exit.caller === exit.player ? "player" : "bot" };
  if (exit?.kind === "reclaimed" && exitRead && mine)
    return exit.paid > 0n ? { kind: "repaid", exit } : { kind: "returned-free", exit };
  if (exit?.kind === "forfeited" && exitRead) return { kind: "forfeited", exit };
  if (exit?.kind === "lost" && exitRead) return { kind: "lost", exit };
  if (mine) return { kind: "back" };
  if (sold) return { kind: "sold-unread" };
  return { kind: "none" };
}

export type OpenScreen = {
  kind: "open";
  card: CardInfo;
  loan: OpenLoan;
  ref: LoanRef;
  viewer: "player" | "other";
  /** Unix seconds. */
  now: bigint;
  owed: bigint;
  overdue: boolean;
  repay: { plan: "usdc" | "token"; held?: bigint };
  venue: VenueView;
  exits: Offer[];
  /** An Exit chosen before the Loan was read, due to start now. */
  run?: ExitIntent;
};

export type ClosedScreen = {
  kind: "closed";
  card: CardInfo;
  mine: boolean;
  how: ClosedHow;
  exit?: LoanExit;
  exitRead: boolean;
  /** The Claim account's balance, 0 while unread; `claimLeft` is undefined while unread. */
  claim: bigint;
  claimLeft?: bigint;
  collected?: { amount: bigint; signature: string };
  venue: VenueView;
  /** The Position belongs to the Loan the last Exit closed (an older one's is not its receipt). */
  ofThisLoan: boolean;
  principal?: bigint;
  hadPosition: boolean;
  exits: Offer[];
};

type EndedScreen = { card: CardInfo; venue: VenueView; signature?: string };

export type LoanScreen =
  | { kind: "unread"; canAct: boolean; pending?: ExitIntent }
  | { kind: "loading" }
  | { kind: "deposited"; card: CardInfo; floor: bigint; isPlayer: boolean }
  | OpenScreen
  | (EndedScreen & { kind: "sold-here"; price: bigint; received: bigint })
  | (EndedScreen & { kind: "returned-here"; repaid: bigint; fee: bigint })
  | ClosedScreen;

const NO_VENUE: VenueView = { key: "none" };

function shownVenue(s: Snapshot): { view: VenueView; offers: Offer[] } {
  const v = s.stored?.venue;
  if (!v) return { view: NO_VENUE, offers: [] };
  const venue = venueOf(v.key);
  const ctx = venueCtx(s);
  return {
    view: { key: v.key, ...venue.show(v.stored, v.facts, ctx) } as VenueView,
    offers: venue.offers(v.stored, v.facts, ctx),
  };
}

/** The open Loan screen's one value. Pure: every rule about what the screen shows lives here. */
export function derive(s: Snapshot): LoanScreen {
  const unread = (): LoanScreen => ({
    kind: "unread",
    canAct: s.viewer !== undefined,
    ...(s.intent && !s.intent.done ? { pending: s.intent.exit } : {}),
  });
  if (!s.loan.known || !s.info.known) {
    const failed = (!s.loan.known && s.loan.failures > 0) || (!s.info.known && s.info.failures > 0);
    return failed ? unread() : { kind: "loading" };
  }
  if (isBehind(s)) return s.loan.failures > 0 ? unread() : { kind: "loading" };
  const card = s.info.value;
  if (s.ended) {
    const { view } = shownVenue(s);
    const e = s.ended;
    return e.kind === "sold"
      ? { kind: "sold-here", card, venue: view, price: e.price, received: e.received, signature: e.signature }
      : { kind: "returned-here", card, venue: view, repaid: e.repaid, fee: e.fee, signature: e.signature };
  }
  const loan = shownLoan(s);
  if (loan === undefined) return { kind: "loading" };
  if (loan !== null && loan.state !== "drawn")
    return { kind: "deposited", card, floor: loan.floor, isPlayer: venueCtx(s).isPlayer };
  if (s.stored?.for !== storedFor(s)) return { kind: "loading" };
  const { view, offers } = shownVenue(s);
  const isPlayer = venueCtx(s).isPlayer;

  if (loan === null) {
    const exit = s.lastExit.known ? s.lastExit.value : undefined;
    const exitRead = s.lastExit.known && s.lastExit.at >= (s.closedAt ?? 0);
    const mine = s.viewer !== undefined && card.owner === s.viewer;
    const hadPosition = view.key !== "none";
    const ofThisLoan = !exit || s.stored?.ref === undefined || s.stored.ref.loanNumber === exit.loanNumber;
    const claim = s.claim.known ? s.claim.value : 0n;
    const trade = view.key === "practice" || view.key === "phoenix" ? view.trade : undefined;
    return {
      kind: "closed",
      card,
      mine,
      how: closedHow({ mine, hadPosition, exit, exitRead }),
      exit,
      exitRead,
      claim,
      claimLeft: s.claim.known ? s.claim.value : undefined,
      collected: s.collected,
      venue: view,
      ofThisLoan,
      principal: ofThisLoan ? trade?.collateral : undefined,
      hadPosition,
      exits: [...(claim > 0n ? [{ exit: "collect" as const, open: true, amount: claim }] : []), ...offers],
    };
  }

  const owed = loan.principal + loan.fee;
  const now = BigInt(Math.floor(s.now / 1000));
  const held = s.usdc.known ? s.usdc.value : undefined;
  const ctx = { isPlayer, viewer: s.viewer };
  return {
    kind: "open",
    card,
    loan,
    ref: { card: s.card, loanNumber: loan.loanNumber },
    viewer: isPlayer ? "player" : "other",
    now,
    owed,
    overdue: loan.deadline - now <= 0n,
    repay: { plan: repayPlan({ owed, balance: held, swaps: s.network === "mainnet" }), held },
    venue: view,
    exits: [playerOffer("repay", owed, ctx), playerOffer("giveup", owed, ctx), ...offers],
    ...(s.intent && !s.intent.done && isPlayer ? { run: s.intent.exit } : {}),
  };
}
