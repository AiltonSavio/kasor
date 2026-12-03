import Link from "next/link";
import { formatUsdc } from "@/lib/money";
import { CARDS } from "@/lib/routes";

export function ShareNotice({
  amount,
  expected = false,
}: {
  amount: bigint | undefined;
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
