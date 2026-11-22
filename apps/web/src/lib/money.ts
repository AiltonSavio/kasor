export const USDC_DECIMALS = 6;
const UNIT = 10n ** BigInt(USDC_DECIMALS);
const CENT = UNIT / 100n;

/** USDC base units as dollars, rounded down to the cent so a figure never overstates: "$51", "$29.75", "$0.30". */
export function formatUsdc(baseUnits: bigint): string {
  const cents = baseUnits / CENT;
  const dollars = cents / 100n;
  const rest = cents % 100n;
  const grouped = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return rest === 0n ? `$${grouped}` : `$${grouped}.${rest.toString().padStart(2, "0")}`;
}

/** Whole or fractional dollars to base units; rejects anything with more than six decimals. */
export function parseUsdc(text: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) throw new Error(`Not a USDC amount: ${text}`);
  const fraction = (match[2] ?? "").padEnd(USDC_DECIMALS, "0");
  return BigInt(match[1]) * UNIT + BigInt(fraction);
}

export const BPS = 10_000n;

/**
 * The most a Player can Draw against a Card: the share of the Buyback Price the program allows, rounded down as
 * the program does, and never above the largest single Loan when that cap is known.
 */
export function maxDraw(buybackPrice: bigint, maxDrawBps: number, maxLoan?: bigint): bigint {
  const share = (buybackPrice * BigInt(maxDrawBps)) / BPS;
  return maxLoan !== undefined && share > maxLoan ? maxLoan : share;
}

/** A signed amount with the sign and two decimals always shown: "+$6.00". The words carry gain or loss, not colour. */
export function formatSigned(baseUnits: bigint): string {
  const abs = baseUnits < 0n ? -baseUnits : baseUnits;
  const cents = abs / CENT;
  const text = `$${(cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${(cents % 100n).toString().padStart(2, "0")}`;
  return baseUnits < 0n && cents > 0n ? `-${text}` : `+${text}`;
}
