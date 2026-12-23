import { AccountRole, type Address, address, isAddress } from "@solana/kit";
import { MEMO_PROGRAM } from "../composedPayment";

/** What a Split says about the token each Answer's Player plays for. */
type Seats = {
  context?: { mint: string };
  answers: readonly { holder?: string; token?: string; tokenUnread?: boolean }[];
};

/**
 * The token a taken Answer plays for: the one its Player signed for, else the page's the Split was opened from. Undefined
 * for a free Answer, and for one whose join has not been read yet, which must not be counted for the opener's token.
 */
export function seatToken({ context, answers }: Seats, answer: number): string | undefined {
  const seat = answers[answer];
  if (!seat?.holder || seat.tokenUnread) return undefined;
  return seat.token ?? context?.mint;
}

/** The token on the viewer's Pack: their Seat's, else the page's they came `from`, else the opener's. */
export function viewerToken(split: Seats, me: string | undefined, from?: string): string | undefined {
  const mine = me === undefined ? -1 : split.answers.findIndex((a) => a.holder === me);
  return mine < 0 ? (from ?? split.context?.mint) : (seatToken(split, mine) ?? from);
}

type Seat = { split: string; answer: number; mint: string };
const PREFIX = "kasor:split-seat";

/** The memo a Player signs in the transaction that takes their Seat (ADR 0032). */
export const seatMemo = ({ split, answer, mint }: Seat) => `${PREFIX}:${split}:${answer}:${mint}`;

/** The token a memo names for this Seat; undefined for any other text. */
export function seatMemoToken(memo: unknown, seat: Omit<Seat, "mint">): string | undefined {
  const start = seatMemo({ ...seat, mint: "" });
  if (typeof memo !== "string" || !memo.startsWith(start)) return undefined;
  const mint = memo.slice(start.length);
  return isAddress(mint) ? mint : undefined;
}

export const seatMemoInstruction = (seat: Seat, player: Address) => ({
  programAddress: address(MEMO_PROGRAM),
  accounts: [{ address: player, role: AccountRole.READONLY_SIGNER }],
  data: new TextEncoder().encode(seatMemo(seat)),
});
