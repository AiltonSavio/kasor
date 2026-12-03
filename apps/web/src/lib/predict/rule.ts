export type PredictKind = "sports" | "crypto" | "round";

export const MIN_GAP_SECONDS = 24n * 3600n;

export function shownForLoan(input: {
  kind: PredictKind;
  closeTime: bigint;
  now: bigint;
  deadline: bigint;
  gap?: bigint;
}): boolean {
  if (input.closeTime <= input.now) return false;
  if (input.kind === "round") return true;
  return input.closeTime <= input.deadline - (input.gap ?? MIN_GAP_SECONDS);
}
