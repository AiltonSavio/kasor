import type { MyTokens } from "@/lib/data/myTokens";
import { HOME, TOKENS } from "@/lib/routes";
import { MY_TOKENS_LIMITS } from "@/lib/tokenPack/held";
import { Button } from "../Button";
import { IntentLink } from "../IntentLink";
import { TokenRow } from "./TokenFindView";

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
      <div className="tk-claimed-away" role="alert">
        <p>{"Your tokens can't be read right now."}</p>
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
      <ul className="tk-found tk-mine">
        {list.tokens.map((token) => (
          <li key={token.mint}>
            <TokenRow token={token} meta={token.value ? `${token.value} held` : undefined} />
          </li>
        ))}
      </ul>
      {unlisted}
    </>
  );
}
