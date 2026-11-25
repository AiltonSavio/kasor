import { explorerTxUrl } from "@/lib/explorer";

/**
 * A quiet link to the transaction behind a result, in a new tab. Nothing at all without a signature: a stand-in trade or bet has no
 * transaction of its own, and no link is shown that would imply one. `what` names what it opens ("purchase", "sale", "borrow").
 */
export function ExplorerLink({
  signature,
  network,
  what,
  showWhat,
}: {
  signature: string | undefined;
  network: "mainnet" | "devnet";
  what: string;
  /** On a screen with two links: "View the borrow on explorer" instead of "View on explorer". */
  showWhat?: boolean;
}) {
  const href = signature ? explorerTxUrl(signature, network) : undefined;
  if (!href) return null;
  return (
    <a
      className="explorer-link"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`View the ${what} on Solana Explorer (opens in a new tab)`}
    >
      {showWhat ? `View the ${what} on explorer` : "View on explorer"}
    </a>
  );
}
