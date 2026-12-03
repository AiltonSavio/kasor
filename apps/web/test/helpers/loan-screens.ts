import type { LoanExit } from "../../src/lib/exit";
import {
  type ClosedScreen,
  derive,
  fold,
  initial,
  type Observation,
  type OpenScreen,
  type VenueKey,
} from "../../src/lib/loanModel";
import type { OpenLoan } from "../../src/lib/loans";
import type { SimulatedTrade } from "../../src/lib/trade";
import type { CardInfo } from "../../src/lib/useYours";

const PLAYER = "P";
const T = 1_700_000_000_000;

const info = (card: string, name: string, owner: string | undefined): CardInfo => ({
  standard: "core",
  borrowable: true,
  address: card,
  name,
  imageUrl: undefined,
  owner,
});

/**
 * The closed Loan screen the open Loan model derives once it has read: the Loan gone, the Card (back
 * with the Player when `mine`), its last Exit, and the Claim account when `claim` is given.
 */
export function closedScreen(input: {
  exit: LoanExit | undefined;
  mine: boolean;
  name?: string;
  claim?: bigint;
  collected?: { amount: bigint; signature: string };
  /** The practice trade this browser kept for the Loan: its collateral is what was drawn. */
  trade?: SimulatedTrade;
}): ClosedScreen {
  const card = input.exit?.card ?? "c";
  const ref = { card, loanNumber: input.exit?.loanNumber ?? 1n };
  const observations: Observation[] = [
    { of: "loan", at: T, value: null },
    { of: "info", at: T, value: info(card, input.name ?? "x", input.mine ? PLAYER : "someone else") },
    {
      of: "stored",
      at: T,
      for: "closed",
      ref,
      venue: input.trade ? { key: "practice", stored: input.trade } : { key: "none", stored: {} },
    },
    { of: "lastExit", at: T, value: input.exit },
    ...(input.claim === undefined ? [] : [{ of: "claim", at: T, value: input.claim } as const]),
    ...(input.collected ? [{ of: "collected", at: T, ...input.collected } as const] : []),
  ];
  const screen = derive(fold(initial({ card, viewer: PLAYER, network: "devnet", now: T }), observations));
  if (screen.kind !== "closed") throw new Error(`the model derived ${screen.kind}, not a closed Loan`);
  return screen;
}

/**
 * The open Loan screen the model derives for the Loan's Player at `now` (Unix seconds): the Loan,
 * the Card, the Position this browser kept, and what its Venue's looks answered.
 */
export function openScreen(input: {
  loan: OpenLoan;
  now: bigint;
  name?: string;
  venue?: { key: VenueKey; stored: unknown };
  looks?: { look: string; value: unknown }[];
}): OpenScreen {
  const { loan } = input;
  const at = Number(input.now) * 1000;
  const observations: Observation[] = [
    { of: "loan", at, value: loan },
    { of: "info", at, value: info(loan.card, input.name ?? "Card", loan.player) },
    {
      of: "stored",
      at,
      for: `loan:${loan.loanNumber}`,
      ref: { card: loan.card, loanNumber: loan.loanNumber },
      venue: input.venue ?? { key: "none", stored: {} },
    },
    ...(input.looks ?? []).map((l) => ({ of: "venue", at, ...l }) as const),
  ];
  const s = initial({ card: loan.card, viewer: loan.player, network: "devnet", now: at });
  const screen = derive(fold(s, observations));
  if (screen.kind !== "open") throw new Error(`the model derived ${screen.kind}, not an open Loan`);
  return screen;
}
