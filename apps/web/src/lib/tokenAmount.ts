import { formatTokenAmount } from "./tokenPay";

/** A token amount: whole from 1,000 up ("1,634,000 BONK"), else to its first figures. */
export function tokenAmount(units: bigint, decimals: number, symbol: string): string {
  const one = 10n ** BigInt(decimals);
  const shown =
    units >= 1000n * one
      ? (units / one).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")
      : formatTokenAmount(units, decimals, "down");
  return `${shown} ${symbol}`;
}

/** A wallet approval or receipt must preserve the last base unit, even above Number.MAX_SAFE_INTEGER. */
export function exactToken(units: bigint, decimals: number, symbol: string): string {
  const one = 10n ** BigInt(decimals);
  const whole = (units / one).toLocaleString("en-US");
  const fraction = (units % one).toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${whole}${fraction ? `.${fraction}` : ""} ${symbol}`;
}
