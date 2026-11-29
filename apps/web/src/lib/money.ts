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

/** USDC base units as dollars with two decimals always, rounded down to the cent, for a column of amounts: "$72.00", "$0.30". */
export function formatCents(baseUnits: bigint): string {
  const cents = baseUnits / CENT;
  const grouped = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${grouped}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/**
 * An amount the Player pays (what is owed, a fee), rounded up to the cent so a figure never understates a cost: a debt of
 * 13.8168 USDC reads "$13.82". With what is received rounded down, a sale's lines add up to the cent.
 */
export function formatOwed(baseUnits: bigint): string {
  return formatUsdc(owedToTheCent(baseUnits));
}

/** `formatOwed` with two decimals always. */
export function formatOwedCents(baseUnits: bigint): string {
  return formatCents(owedToTheCent(baseUnits));
}

/** An amount owed, rounded up to the cent, in base units: what `formatOwed` shows, for totals that must add up to their rows. */
export function owedToTheCent(baseUnits: bigint): bigint {
  return ((baseUnits + CENT - 1n) / CENT) * CENT;
}

/** The exact amount with every decimal the chain moved, for checking against an explorer: "59.1832 USDC", "73 USDC". */
export function formatExact(baseUnits: bigint): string {
  const whole = baseUnits / UNIT;
  const fraction = (baseUnits % UNIT).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${fraction ? `${grouped}.${fraction}` : grouped} USDC`;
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
