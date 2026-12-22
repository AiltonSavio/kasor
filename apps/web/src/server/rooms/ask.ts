import { isAddress } from "@solana/kit";
import type { Reserve } from "@/lib/games/rooms";

export const idPattern = /^[0-9a-f]{64}$/;
export const tokenPattern = /^[0-9a-f]{32}$/;
const matches = (pattern: RegExp, value: unknown) => typeof value === "string" && pattern.test(value);

/** Whether a request for a Seat has every field its kind needs. */
export function validReserve(input: unknown): input is Reserve {
  if (!input || typeof input !== "object") return false;
  const { kind, mint, code, hash, test, again, id, secret, mode } = input as Record<string, unknown>;
  return (
    typeof mint === "string" &&
    isAddress(mint) &&
    typeof code === "string" &&
    matches(idPattern, hash) &&
    (test === undefined || test === true) &&
    (mode === undefined || mode === "battle") &&
    (kind === "public" ||
      kind === "private" ||
      (kind === "again" && matches(idPattern, again)) ||
      (kind === "invite" && matches(idPattern, id) && matches(tokenPattern, secret)))
  );
}
