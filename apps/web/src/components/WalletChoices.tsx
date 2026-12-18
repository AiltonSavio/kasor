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

/** A wallet's mark, drawn small beside its name: Phantom's ghost on violet, Solflare's flare on yellow. */
function WalletMark({ wallet }: { wallet: "phantom" | "solflare" }) {
  return (
    <svg
      className="wallet-mark"
      data-wallet={wallet}
      width="28"
      height="28"
      viewBox="0 0 28 28"
      aria-hidden="true"
    >
      {wallet === "phantom" ? (
        <>
          <rect width="28" height="28" rx="8" fill="#ab9ff2" />
          <path
            fill="#fff"
            d="M14 6.5c-4.1 0-7.2 3.3-7.2 8v5.1c0 1 .9 1.6 1.7.9l1.2-1 1.4 1.4c.4.4 1 .4 1.4 0l1.5-1.5 1.5 1.5c.4.4 1 .4 1.4 0l1.4-1.4 1.2 1c.8.7 1.7.1 1.7-.9v-5.1c0-4.7-3.1-8-7.2-8Z"
          />
          <circle cx="11.3" cy="13.5" r="1.3" fill="#ab9ff2" />
          <circle cx="16.7" cy="13.5" r="1.3" fill="#ab9ff2" />
        </>
      ) : (
        <>
          <rect width="28" height="28" rx="8" fill="#ffef46" />
          <circle cx="14" cy="14" r="4" fill="#111" />
          <path
            stroke="#111"
            strokeWidth="2"
            strokeLinecap="round"
            d="M14 5v3M14 20v3M5 14h3M20 14h3M7.6 7.6l2.1 2.1M18.3 18.3l2.1 2.1M7.6 20.4l2.1-2.1M18.3 9.7l2.1-2.1"
          />
        </>
      )}
    </svg>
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
          Continue in browser
        </Button>
      </div>
    </main>
  );
}
