"use client";

import { type ReactNode, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import type { TokenAppearance } from "@/lib/data/appearance";
import { mintFromText } from "@/lib/tokenPack/mintFromText";
import { Button } from "../Button";

import "./creator-entry.css";

/** What the entry knows about the mint in its field, before Preview. */
export type MintLookup =
  | { state: "none"; mint?: undefined }
  | { state: "looking" | "unknown" | "unavailable"; mint: string }
  | { state: "found"; mint: string; token: TokenAppearance };

export type CreatorEntryProps = {
  ready: boolean;
  text: string;
  onText: (text: string) => void;
  lookup: MintLookup;
  invalid: boolean;
  onPreview: () => void;
  children?: ReactNode;
};

/** What the entry shows for the mint in its field, from the token details read for it. A found token stays found. */
export function mintLookup(
  mint: string | undefined,
  read: { data?: TokenAppearance; isError: boolean },
): MintLookup {
  if (!mint) return { state: "none" };
  const token = read.data;
  if (token?.name || token?.symbol) return { state: "found", mint, token };
  if (token) return { state: "unknown", mint };
  return read.isError ? { state: "unavailable", mint } : { state: "looking", mint };
}

/** Manage its page: what a creator can change, what proof editing needs, then the mint and the token it names. */
export function CreatorEntryView({
  ready,
  text,
  onText,
  lookup,
  invalid,
  onPreview,
  children,
}: CreatorEntryProps) {
  return (
    <div className="creator-entry">
      <small>Kasor / For token creators</small>
      <h1>Manage your token’s page</h1>
      <p>
        Verified creators set their token page’s Packs, name, intro, links, colors, layout and artwork, and
        the payment it suggests.
      </p>
      <p>
        Editing needs proof you control this mint: Kasor approves the project once a statement naming your
        wallet is in its website’s DNS and its repository, then you sign each change.
      </p>
      <form
        className="mint-line"
        onSubmit={(event) => {
          event.preventDefault();
          onPreview();
        }}
      >
        <label>
          Token mint address
          <input
            disabled={!ready}
            name="mint"
            value={text}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            placeholder="Paste the mint or a link to it"
            onPaste={(event) => {
              const mint = mintFromText(event.clipboardData.getData("text"));
              if (!mint) return;
              event.preventDefault();
              onText(mint);
            }}
            onChange={(event) => onText(event.target.value)}
          />
        </label>
        <Found lookup={lookup} />
        <Button disabled={!ready} type="submit" variant="primary">
          Preview Pack
        </Button>
        {invalid && (
          <p role="alert">Paste one Solana token mint address, or a link that names only that mint.</p>
        )}
      </form>
      {children}
    </div>
  );
}

function Found({ lookup }: { lookup: MintLookup }) {
  if (lookup.state === "none") return null;
  const { mint } = lookup;
  return (
    <output className="mint-found" data-state={lookup.state} title={mint}>
      {lookup.state === "found" ? (
        <>
          <TokenMark token={lookup.token} />
          <span>
            <strong>{lookup.token.name || lookup.token.symbol}</strong>
            {lookup.token.symbol && ` $${lookup.token.symbol.toUpperCase()}`}
          </span>
          <code>{shortAddress(mint)}</code>
        </>
      ) : lookup.state === "looking" ? (
        <span>Looking up this mint…</span>
      ) : lookup.state === "unknown" ? (
        <span>No token details found for {shortAddress(mint)}. You can still preview it.</span>
      ) : (
        <span>Token details unavailable for {shortAddress(mint)}. You can still preview it.</span>
      )}
    </output>
  );
}

function TokenMark({ token }: { token: TokenAppearance }) {
  const [failed, setFailed] = useState(false);
  return token.image && !failed ? (
    // biome-ignore lint/performance/noImgElement: a token's picture from CoinGecko's image hosts, any size, not optimised by Next
    <img src={token.image} alt="" onError={() => setFailed(true)} />
  ) : (
    <i aria-hidden="true">{Array.from(token.symbol ?? token.name ?? "?")[0]?.toUpperCase()}</i>
  );
}
