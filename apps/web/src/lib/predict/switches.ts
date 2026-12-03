import { MIN_GAP_SECONDS } from "./rule";

export const ROUNDS_ENABLED = false;

export const SANDBOX_GAP_SECONDS = 120n;

export function gapSecondsFor(network: "mainnet" | "devnet"): bigint {
  return network === "mainnet" ? MIN_GAP_SECONDS : SANDBOX_GAP_SECONDS;
}

export function gapWords(seconds: bigint): string {
  const unit = (n: bigint, word: string) => `${n} ${word}${n === 1n ? "" : "s"}`;
  if (seconds % 3600n === 0n) return unit(seconds / 3600n, "hour");
  if (seconds % 60n === 0n) return unit(seconds / 60n, "minute");
  return unit(seconds, "second");
}

export function shortSeriesFor(network: "mainnet" | "devnet"): boolean {
  return network !== "mainnet";
}

export function pmGapSecondsFor(network: "mainnet" | "devnet"): bigint {
  return network === "mainnet" ? 21_600n : 0n;
}
