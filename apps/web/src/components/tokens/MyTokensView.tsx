import { InPlace } from "@/components/InPlace";
import type { MyTokens } from "@/lib/data/myTokens";
import { HOME, mintPath, TOKENS } from "@/lib/routes";
import { type HeldToken, MY_TOKENS_LIMITS, NO_PRICE_WORDS } from "@/lib/tokenPack/held";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { LitLight } from "../LitLight";
import { TokenMark } from "./TokensView";

/** The connected wallet's tokens on the Tokens page: each a row to its page, or the words for why there are none. */
export function MyTokensView({ list, onConnect }: { list: MyTokens; onConnect: () => void }) {
  if (list.kind === "connect")
    return (
      <div className="tk-claimed-away">
        <p>Connect a wallet to see the tokens you hold.</p>
        <Button variant="secondary" onClick={onConnect}>
          Connect wallet
        </Button>
      </div>
    );
  if (list.kind === "reading")
    return (
      <p className="tk-claimed-away" role="status">
        Reading your tokens…
      </p>
    );
  if (list.kind === "failed")
    return (
      <div className="tk-claimed-away">
        <InPlace because="screen">{"Your tokens can't be read right now."}</InPlace>
        <Button variant="secondary" pending={list.retrying} onClick={list.retry}>
          Try again
        </Button>
      </div>
    );
  const unlisted =
    list.more > 0 ? (
      <p className="tk-note">
        {list.more === 1 ? "1 more token is not listed." : `${list.more} more tokens are not listed.`}{" "}
        <IntentLink className="tk-link" href={HOME}>
          Find one by its name or mint
        </IntentLink>
      </p>
    ) : null;
  if (!list.tokens.length)
    return (
      <>
        <div className="tk-claimed-away">
          <p>
            {list.dust > 0
              ? `This wallet holds only tokens worth under $${MY_TOKENS_LIMITS.dustUsd}.`
              : "This wallet holds no tokens yet."}
          </p>
          <IntentLink className="tk-claimed-all" href={TOKENS}>
            See all tokens
          </IntentLink>
        </div>
        {unlisted}
      </>
    );
  return (
    <>
      <ul className="tk-mine">
        {list.tokens.map((token) => (
          <li key={token.mint}>
            <HeldTile token={token} />
          </li>
        ))}
      </ul>
      {unlisted}
    </>
  );
}

/** One held token: a tile that opens its page, with what the wallet holds of it; with no price, dimmed and saying so there. */
function HeldTile({ token }: { token: HeldToken }) {
  const names = (
    <>
      <TokenMark token={token} />
      <span className="tk-mine-name">
        <strong>{token.name}</strong>
        {token.symbol !== token.name ? <span>{token.symbol}</span> : null}
      </span>
    </>
  );
  if (!token.supported)
    return (
      <div className="lit tk-mine-tile" aria-disabled="true">
        <LitLight />
        {names}
        <span className="tk-mine-held tk-mine-none">
          <strong>{NO_PRICE_WORDS.head}</strong>
          <span>{NO_PRICE_WORDS.note}</span>
        </span>
      </div>
    );
  return (
    <IntentLink className="lit tk-mine-tile" href={mintPath(token.mint)}>
      <LitLight art={token.image} />
      {names}
      <span className="tk-mine-held">
        <strong>{token.value}</strong>
        <span>held</span>
      </span>
    </IntentLink>
  );
}
