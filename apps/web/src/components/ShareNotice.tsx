import Link from "next/link";
import { formatUsdc } from "@/lib/money";
import { CARDS } from "@/lib/routes";

/**
 * On the main page, when something is waiting for the Player after a Card closed (their share of a sale, or what was left of a
 * forfeited Card's receipt): one compact line on a solid surface that says so and opens Your Cards, where it is collected on
 * the Card or row it belongs to. It never collects. What waits is money that is the Player's; it is never negative.
 */
export function ShareNotice({
  amount,
  expected = false,
}: {
  /** Undefined while the balance is read. */
  amount: bigint | undefined;
  /** A share was waiting last time: while reading, the banner's place is kept. */
  expected?: boolean;
}) {
  if (amount === undefined) {
    return expected ? (
      <span className="share-notice sk-share" aria-hidden="true">
        <span className="share-text">{"\u00a0"}</span>
      </span>
    ) : null;
  }
  if (amount <= 0n) return null;
  return (
    <Link href={CARDS} className="share-notice">
      <span className="share-text">
        <span className="share-amount">{formatUsdc(amount)}</span> is waiting for you
      </span>
      <span className="share-go">
        Your Cards
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none">
          <path
            d="M6 3l5 5-5 5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    </Link>
  );
}
