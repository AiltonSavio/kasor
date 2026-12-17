import { walletLinks } from "@/lib/walletLink";
import { Button } from "./Button";

export function WalletChoices({ origin, path }: { origin: string; path: string }) {
  const links = walletLinks(origin, path);
  return (
    <main className="page">
      <div className="actions">
        <Button href={links.phantom}>Open in Phantom</Button>
        <Button href={links.solflare}>Open in Solflare</Button>
        <Button variant="quiet" href={path}>
          Continue in browser
        </Button>
      </div>
    </main>
  );
}
