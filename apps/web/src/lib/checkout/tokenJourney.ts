import { NETWORKS } from "../config";
import { soldDollars } from "../money";
import { cardCheckoutPath } from "../routes";
import { mintPath } from "../tokenPack/mintPath";
import type { PublicSessionView } from "./session";
import { depositOf } from "./swapMode";

export {
  type JourneyEnding,
  type JourneyInput,
  type JourneyScreen,
  journeyScreen,
  type SaleReceipt,
  TIMED_OUT,
} from "../checkoutRun/journey";

/**
 * The way back into a checkout: the Card's screen with its choices or receipt once the Card is known, else the token
 * page with the Pack chosen, which waits in place for the Pack to open.
 */
export function checkoutReturnPath(s: PublicSessionView, code: string): string {
  if (s.card) return cardCheckoutPath(s.card.address, s.id);
  return mintPath(s.destination ?? NETWORKS.mainnet.usdcMint, code, { session: s.id });
}

/** One unfinished checkout on Your Cards: what it waits for, and the way back into it. */
export function unfinishedCheckout(s: PublicSessionView): { text: string; href: string } | undefined {
  if (s.state === "sold" && depositOf(s)) return undefined;
  // Its Purchase's own notice says why it has not opened, when the money comes back and links the payment.
  if (s.state === "paid" && s.stuck) return undefined;
  const code = s.pack?.code ?? s.confirming?.code;
  if (!code) return undefined;
  const href = checkoutReturnPath(s, code);
  const text =
    s.state === "opened"
      ? "Your payment for a Pack is confirming."
      : s.state === "paid"
        ? "Your Pack is paid for and opening."
        : s.state === "revealed"
          ? s.salePending
            ? `Checking the sale of ${s.card?.name ?? "your Card"}.`
            : `${s.card?.name ?? "Your Card"} waits: keep it or sell it.`
          : s.state === "sold" && s.sale
            ? `Sold for ${soldDollars(BigInt(s.sale.amount))}: its USDC waits for the swap into your token.`
            : undefined;
  return text ? { text, href } : undefined;
}
