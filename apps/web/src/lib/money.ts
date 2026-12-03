export const USDC_DECIMALS = 6;
const UNIT = 10n ** BigInt(USDC_DECIMALS);
const CENT = UNIT / 100n;

export function formatUsdc(baseUnits: bigint): string {
  const cents = baseUnits / CENT;
  const dollars = cents / 100n;
  const rest = cents % 100n;
  const grouped = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return rest === 0n ? `$${grouped}` : `$${grouped}.${rest.toString().padStart(2, "0")}`;
}

export function formatCents(baseUnits: bigint): string {
  const cents = baseUnits / CENT;
  const grouped = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${grouped}.${(cents % 100n).toString().padStart(2, "0")}`;
}

export function formatOwed(baseUnits: bigint): string {
  return formatUsdc(owedToTheCent(baseUnits));
}

export function formatOwedCents(baseUnits: bigint): string {
  return formatCents(owedToTheCent(baseUnits));
}

export function owedToTheCent(baseUnits: bigint): bigint {
  return ((baseUnits + CENT - 1n) / CENT) * CENT;
}

export function formatExact(baseUnits: bigint): string {
  const whole = baseUnits / UNIT;
  const fraction = (baseUnits % UNIT).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${fraction ? `${grouped}.${fraction}` : grouped} USDC`;
}

export function parseUsdc(text: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) throw new Error(`Not a USDC amount: ${text}`);
  const fraction = (match[2] ?? "").padEnd(USDC_DECIMALS, "0");
  return BigInt(match[1]) * UNIT + BigInt(fraction);
}

export const BPS = 10_000n;

export function maxDraw(buybackPrice: bigint, maxDrawBps: number, maxLoan?: bigint): bigint {
  const share = (buybackPrice * BigInt(maxDrawBps)) / BPS;
  return maxLoan !== undefined && share > maxLoan ? maxLoan : share;
}

export function formatSigned(baseUnits: bigint): string {
  const abs = baseUnits < 0n ? -baseUnits : baseUnits;
  const cents = abs / CENT;
  const text = `$${(cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${(cents % 100n).toString().padStart(2, "0")}`;
  return baseUnits < 0n && cents > 0n ? `-${text}` : `+${text}`;
}
