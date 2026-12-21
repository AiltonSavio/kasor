import { explorerTxUrl } from "@/lib/explorer";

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
  return <ExplorerIconLink href={href} name={name} title={name} />;
}

export function ExplorerIconLink({ href, name, title }: { href: string; name: string; title: string }) {
  return (
    <a className="explorer-icon" href={href} target="_blank" rel="noopener noreferrer" title={title}>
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
