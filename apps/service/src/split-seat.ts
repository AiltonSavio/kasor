import { getPackSplitDecoder, KASOR_PROGRAM_ADDRESS, SplitState } from "@kasor/sdk";
import { type Address, isAddress } from "@solana/kit";
import type { Chain } from "./chain";

export type SeatRequest = { split: Address; answer: number };
export type SeatRefusal = {
  reason: "split-unavailable" | "split-seat-taken" | "split-price";
  message: string;
};

const DEFAULT = "11111111111111111111111111111111";

export function parseSeat(raw: unknown): SeatRequest | { error: string } | undefined {
  if (raw === undefined) return undefined;
  const seat = raw as { split?: unknown; answer?: unknown } | null;
  if (!seat || typeof seat.split !== "string" || !isAddress(seat.split))
    return { error: "split.split is not an address" };
  if (typeof seat.answer !== "number" || !Number.isInteger(seat.answer) || seat.answer < 0 || seat.answer > 5)
    return { error: "split.answer is not one of a split's answers" };
  return { split: seat.split, answer: seat.answer };
}

export async function checkSeat(
  chain: Chain,
  input: SeatRequest & { player: Address; principal: bigint; now: bigint },
): Promise<SeatRequest | SeatRefusal> {
  const unavailable: SeatRefusal = {
    reason: "split-unavailable",
    message: "This split is no longer taking Players, so nothing is borrowed for it.",
  };
  const account = await chain.getAccount(input.split);
  if (!account || account.owner !== KASOR_PROGRAM_ADDRESS) return unavailable;
  let split: ReturnType<ReturnType<typeof getPackSplitDecoder>["decode"]>;
  try {
    split = getPackSplitDecoder().decode(account.data);
  } catch {
    return unavailable;
  }
  if (split.state !== SplitState.Open || input.now > split.joinDeadline) return unavailable;
  const seat = input.answer < split.answerCount ? split.answers[input.answer] : undefined;
  if (!seat) return unavailable;
  const held = split.answers.slice(0, split.answerCount).some((a) => a.holder === input.player);
  if (seat.holder !== DEFAULT || held) {
    return {
      reason: "split-seat-taken",
      message: "Someone took this answer first, so nothing is borrowed for it. Pick another.",
    };
  }
  if (seat.price !== input.principal) {
    return {
      reason: "split-price",
      message: "The amount to borrow is not this answer's price, so nothing is borrowed.",
    };
  }
  return { split: input.split, answer: input.answer };
}
