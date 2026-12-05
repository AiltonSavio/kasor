import { formatShortfall, formatUsdc } from "./money";
import { formatPrice } from "./packs";

export type RipActionInput = {
  price: number | undefined;
  hasWallet: boolean;
  balance: bigint | undefined;
  leaving: boolean;
  starterOnItsWay: boolean;
  swaps?: boolean;
};

export type RipAction = {
  label: string;
  disabled: boolean;
  note: "short" | "adding" | undefined;
  offer?: "other-token";
};

export function ripAction({
  price,
  hasWallet,
  balance,
  leaving,
  starterOnItsWay,
  swaps,
}: RipActionInput): RipAction {
  if (hasWallet && starterOnItsWay)
    return { label: "Adding your starter funds", disabled: true, note: "adding" };
  const cost = price === undefined ? undefined : BigInt(price) * 1_000_000n;
  const short = cost !== undefined && balance !== undefined && balance < cost ? cost - balance : undefined;
  const afford = cost !== undefined && balance !== undefined && balance >= cost;
  if (swaps && hasWallet && short !== undefined && !leaving && price !== undefined)
    return { label: `Rip · ${formatPrice(price)}`, disabled: false, note: "short", offer: "other-token" };
  return {
    label:
      price === undefined
        ? "Rip"
        : hasWallet && short !== undefined
          ? `Need ${formatShortfall(short)} more`
          : `Rip · ${formatPrice(price)}`,
    disabled: leaving || (hasWallet && !afford),
    note: hasWallet && short !== undefined ? "short" : undefined,
  };
}

export function starterIsFor(starterAddress: string | undefined, walletAddress: string | undefined): boolean {
  return starterAddress !== undefined && starterAddress === walletAddress;
}

/** Why the Rip button asks for more: a refused starter request says so itself, since the balance alone reads as a bug. */
export function shortHint({
  price,
  balance,
  starterRefusal,
}: {
  price: number;
  balance: bigint | undefined;
  starterRefusal: string | undefined;
}): string {
  if (starterRefusal && (balance === undefined || balance === 0n))
    return `${starterRefusal} Your account has a button to ask again.`;
  return `This pack costs ${formatPrice(price)}. Your balance is ${balance !== undefined ? formatUsdc(balance) : "unknown"}.`;
}
