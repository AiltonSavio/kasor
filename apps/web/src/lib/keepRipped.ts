import { stashReveal } from "./cardData";
import { priced, type Ripped } from "./flow";
import { markJustRipped } from "./justRipped";
import { saveReceipt } from "./receipts";

/**
 * What a delivered pack leaves for its Card's screen: the reveal, the purchase's receipt and the just-ripped mark. A
 * Card with no price yet leaves no reveal: its screen reads the Card and its price itself.
 */
export function keepRipped(ripped: Ripped, wallet: string): void {
  if (priced(ripped)) stashReveal(ripped);
  saveReceipt(ripped.card.address, "purchase", ripped.paymentSignature);
  markJustRipped(sessionStorage, ripped.card.address, wallet, ripped.purchaseId);
}
