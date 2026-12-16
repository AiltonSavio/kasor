import type { AttestOutcome, RefusalReason, UnavailableReason } from "./attestor";

export const refuse = (reason: RefusalReason, message: string): Extract<AttestOutcome, { ok: false }> => ({
  ok: false,
  kind: "refused",
  reason,
  message,
});
export const unavailable = (
  reason: UnavailableReason,
  detail: string,
): Extract<AttestOutcome, { ok: false }> => ({
  ok: false,
  kind: "unavailable",
  reason,
  message:
    reason === "chain-unreachable"
      ? "The Attestor could not read the chain; try again."
      : reason === "email-store-unavailable"
        ? "The Attestor could not keep the address left for this Loan; try again."
        : reason === "collector-crypt-busy"
          ? "The Attestor has too many requests waiting on Collector Crypt; try again shortly."
          : "The Attestor could not reach Collector Crypt; try again.",
  detail,
});

export function chainUnreachable(error: unknown) {
  return unavailable("chain-unreachable", error instanceof Error ? error.message : String(error));
}
