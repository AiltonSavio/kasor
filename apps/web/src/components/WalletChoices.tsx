import { tokenWords } from "@/lib/linkPreview";
import { walletLinks } from "@/lib/walletLink";
import { Button } from "./Button";

type Opening = {
  token?: { symbol: string; name?: string; image?: string };
  /** The owner's page title, which names the token where the page set one. */
  pageTitle?: string;
  pack?: { name: string; price: number };
};

/** The three ways into a token page on a phone, headed by what is being opened: the token's logo and name, and the Pack. */
export function WalletChoices({
  origin,
  path,
  token,
  pageTitle,
  pack,
}: { origin: string; path: string } & Opening) {
  const links = walletLinks(origin, path);
  return (
    <main className="page">
      {token && (
        <header className="opening">
          {token.image && (
            // biome-ignore lint/performance/noImgElement: a remote token logo drawn once at a fixed size
            <img className="opening-logo" src={token.image} width={64} height={64} alt="" />
          )}
          <h1 className="opening-name">{pageTitle || tokenWords(token)}</h1>
          {pack && (
            <p className="opening-pack">
              {pack.name} · ${pack.price}
            </p>
          )}
        </header>
      )}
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
