import type { DrawBinding } from "@card-margin/sdk";
import { limitReason } from "@/lib/borrow";
import { Info } from "./Info";

/**
 * An info button beside the amount that says, in a few words, why the most is what it is, when the limit is the Pool's or the
 * single-Loan cap rather than the Card's. Nothing is drawn when the Card sets the most.
 */
export function LimitInfo({ binding }: { binding: DrawBinding }) {
  const reason = limitReason(binding);
  if (!reason) return null;
  return <Info label="why this is the most">{reason}</Info>;
}
