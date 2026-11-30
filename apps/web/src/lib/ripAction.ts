import { formatUsdc } from "./money";
import { formatPrice } from "./packs";

export type RipActionInput = {
  /** The chosen pack's price in dollars, once the list has loaded. */
  price: number | undefined;
  hasWallet: boolean;
  /** USDC in base units; undefined while it is unread. */
  balance: bigint | undefined;
  leaving: boolean;
  /** A demo wallet's starter funds are on their way, so its balance is not final. */
  starterOnItsWay: boolean;
};

export type RipAction = {
  label: string;
  disabled: boolean;
  /** "short" shows how far the balance is from the price; "adding" says the starter funds are coming. */
  note: "short" | "adding" | undefined;
};

/** What the Rip button says and whether it can be pressed, from the pack, the wallet and its balance. */
export function ripAction({
  price,
  hasWallet,
  balance,
  leaving,
  starterOnItsWay,
}: RipActionInput): RipAction {
  if (hasWallet && starterOnItsWay)
    return { label: "Adding your starter funds", disabled: true, note: "adding" };
  const cost = price === undefined ? undefined : BigInt(price) * 1_000_000n;
  const short = cost !== undefined && balance !== undefined && balance < cost ? cost - balance : undefined;
  const afford = cost !== undefined && balance !== undefined && balance >= cost;
  return {
    label:
      price === undefined
        ? "Rip"
        : hasWallet && short !== undefined
          ? `Need ${formatUsdc(short)} more`
          : `Rip · ${formatPrice(price)}`,
    disabled: leaving || (hasWallet && !afford),
    note: hasWallet && short !== undefined ? "short" : undefined,
  };
}

/** Starter funds count as on their way only for the demo wallet they were requested for, never for another one that connects. */
export function starterIsFor(starterAddress: string | undefined, walletAddress: string | undefined): boolean {
  return starterAddress !== undefined && starterAddress === walletAddress;
}
