import { type PreviewToken, tokenWords } from "@/lib/linkPreview";
import { DISC, PACK_H, PACK_W } from "@/lib/pouchArt";
import { accentStyle, type PageAccent } from "@/lib/tokenAccent";
import { walletLinks } from "@/lib/walletLink";
import { Button } from "./Button";

type Opening = {
  token?: PreviewToken;
  /** The owner's page title, which names the token where the page set one. */
  ownerTitle?: string;
  /** `art` is the Pack's Pouch (`lib/pouchArt`). */
  pack?: { name: string; price: number; art: string };
  /** The owner's page colour as the page wears it; none leaves Kasor's own look. */
  accent?: PageAccent;
};

/** A wallet's own icon (`public/wallets`, as the wallet publishes it for Solana's wallet adapter), small beside its name. */
function WalletMark({ wallet }: { wallet: "phantom" | "solflare" }) {
  return (
    // biome-ignore lint/performance/noImgElement: a small static icon
    <img
      className="wallet-mark"
      data-wallet={wallet}
      src={`/wallets/${wallet}.svg`}
      width={28}
      height={28}
      alt=""
    />
  );
}

/** The Pack's Pouch with the token's logo on its empty disc, as the page shows it. */
function Pouch({ art, token }: { art: string; token?: PreviewToken }) {
  const disc = {
    left: `${((DISC.x - DISC.r) * 100).toFixed(2)}%`,
    top: `${(((DISC.y * PACK_H - DISC.r * PACK_W) / PACK_H) * 100).toFixed(2)}%`,
    width: `${(DISC.r * 200).toFixed(2)}%`,
  };
  return (
    <div className="opening-pouch" aria-hidden="true">
      {/* biome-ignore lint/performance/noImgElement: static Pouch art */}
      <img src={art} width={PACK_W} height={PACK_H} alt="" />
      {token?.image ? (
        // biome-ignore lint/performance/noImgElement: a remote token logo laid on the Pouch's disc
        <img className="opening-seal" src={token.image} style={disc} alt="" />
      ) : (
        <span className="opening-seal opening-letter" style={disc}>
          {(token?.symbol || token?.name || "").charAt(0).toUpperCase()}
        </span>
      )}
    </div>
  );
}

/**
 * The three ways into a token page on a phone, headed by what is being opened: the Pack's Pouch wearing the token's
 * logo, the token's name and the Pack and its price, in the owner's page colours when the token has a page.
 */
export function WalletChoices({
  origin,
  path,
  token,
  ownerTitle,
  pack,
  accent,
}: { origin: string; path: string } & Opening) {
  const links = walletLinks(origin, path);
  const style = accentStyle(accent);
  return (
    <main className="page wallet-choices" data-accent={style ? "token" : undefined} style={style}>
      {(token || ownerTitle) && (
        <header className="opening">
          {pack ? (
            <Pouch art={pack.art} token={token} />
          ) : (
            token?.image && (
              // biome-ignore lint/performance/noImgElement: a remote token logo drawn once at a fixed size
              <img className="opening-logo" src={token.image} width={96} height={96} alt="" />
            )
          )}
          <h1 className="opening-name">{ownerTitle || (token && tokenWords(token))}</h1>
          {pack && (
            <p className="opening-pack">
              {pack.name} · ${pack.price}
            </p>
          )}
        </header>
      )}
      <div className="actions">
        <Button variant="primary" href={links.phantom}>
          <WalletMark wallet="phantom" />
          Open in Phantom
        </Button>
        <Button href={links.solflare}>
          <WalletMark wallet="solflare" />
          Open in Solflare
        </Button>
        <Button variant="quiet" href={path}>
          Continue in the browser
        </Button>
      </div>
    </main>
  );
}
