import { explorerTxUrl } from "@/lib/explorer";

/**
 * A small external-link icon beside the thing a transaction proves (a receipt line, a row, a "Collected $3.73" notice), opening
 * it on the explorer in a new tab. It is never placed alone: the words it belongs to sit next to it. Nothing at all without a
 * signature: a stand-in trade or bet has no transaction of its own, and no link is shown that would imply one. `what` names what
 * it opens ("purchase", "sale", "borrow"), for its accessible name.
 */
export function ExplorerLink({
  signature,
  network,
  what,
}: {
  signature: string | undefined;
  network: "mainnet" | "devnet";
  what: string;
}) {
  const href = signature ? explorerTxUrl(signature, network) : undefined;
  if (!href) return null;
  const name = `View the ${what} on the explorer`;
  return (
    <a className="explorer-icon" href={href} target="_blank" rel="noopener noreferrer" title={name}>
      <span className="visually-hidden">{name}</span>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none">
        <path
          d="M6.5 3.5H4a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 4 13.5h7a1.5 1.5 0 0 0 1.5-1.5V9.5M9.5 2.5h4v4M13.5 2.5l-6 6"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </a>
  );
}
