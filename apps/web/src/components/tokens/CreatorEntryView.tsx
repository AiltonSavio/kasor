"use client";

import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import type { TokenAppearance } from "@/lib/data/appearance";
import { usePublicPage } from "@/lib/data/community";
import { usePackList } from "@/lib/data/packs";
import { mintIdentityRead } from "@/lib/data/tokenPacks";
import { CREATOR_SMALL_ART_TO, preloadVault } from "@/lib/stageArt";
import { tokenSeal } from "@/lib/tokenMedallion";
import { pagePacks } from "@/lib/tokenPack/community";
import { mintFromText } from "@/lib/tokenPack/mintFromText";
import { cashtag } from "@/lib/tokenTicker";
import { Button } from "../Button";
import { PackArt, type PackArtwork, PackFace } from "../PackArt";
import { SiteHeader } from "../SiteHeader";
import { useWallet } from "../WalletContext";
import { CoinGeckoLink } from "./CoinGeckoLink";

import "./creator-entry.css";
import { InPlace } from "@/components/InPlace";

/** What the entry knows about the mint in its field, before Design page. */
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
  onPreview: (mint?: string) => void;
  pack?: PackArtwork | "live";
  access?: string;
  retryAccess?: () => void;
  /** Shown below the form: how a refused wallet can still be named, when it can. */
  after?: ReactNode;
  tokens?: Holding[];
  status?: "ready" | "loading" | "failed";
  retry?: () => void;
  onPick?: (mint: string) => void;
};
export type Holding = TokenAppearance & { mint: string; value?: string; valueUsd?: number };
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

export function CreatorEntryView({
  ready,
  pack,
  text,
  onText,
  lookup,
  invalid,
  onPreview,
  access,
  retryAccess,
  after,
  tokens = [],
  status = "ready",
  retry,
  onPick = onText,
}: CreatorEntryProps) {
  const search = lookup.mint ? "" : text.trim().toLowerCase();
  const sorted = tokens.slice(0, 3);
  const filtered = sorted.filter((t) =>
    [t.name, t.symbol, t.mint].some((v) => v?.toLowerCase().includes(search)),
  );
  const selected = lookup.mint ? sorted.find((t) => t.mint === lookup.mint) : undefined;
  const mint = lookup.mint;
  const token = lookup.state === "found" ? lookup.token : selected;

  const field = useRef<HTMLInputElement>(null);
  return (
    <EntryLayout
      mint={mint}
      pouch={
        mint ? (
          pack === "live" ? (
            <LivePouch mint={mint} token={token} />
          ) : pack ? (
            <PackArt key={mint} pack={pack} {...tokenSeal(token)} accent="var(--brass-pale)" />
          ) : (
            <PackFace price={5000} category="Mixed" {...tokenSeal(token)} />
          )
        ) : undefined
      }
    >
      <form
        className="mint-line"
        onSubmit={(event) => {
          event.preventDefault();
          onPreview(mint ?? filtered[0]?.mint);
        }}
      >
        <div className="mint-field">
          <input
            id="creator-mint"
            ref={field}
            disabled={!ready}
            name="mint"
            value={text}
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search or paste a mint or link"
            aria-label="Search or paste a mint or link"
            onPaste={(event) => {
              const mint = mintFromText(event.clipboardData.getData("text"));
              if (!mint) return;
              event.preventDefault();
              onPick(mint);
            }}
            onChange={(event) => onText(event.target.value)}
          />
          {text ? (
            <Button
              variant="quiet"
              size="small"
              aria-label="Clear"
              disabled={!ready}
              onClick={() => {
                onText("");
                field.current?.focus();
              }}
            >
              ×
            </Button>
          ) : (
            <Button
              variant="quiet"
              size="small"
              disabled={!ready}
              onClick={() =>
                navigator.clipboard
                  ?.readText()
                  .then((copied) => onPick(mintFromText(copied) ?? copied.trim()))
                  .catch(() => field.current?.focus())
              }
            >
              Paste
            </Button>
          )}
        </div>
        <div className="creator-holdings">
          {status === "loading" ? (
            <p role="status">Loading tokens…</p>
          ) : status === "failed" ? (
            <InPlace because="screen">
              Couldn’t load tokens.{" "}
              <Button size="text" onClick={retry}>
                Retry
              </Button>
            </InPlace>
          ) : !tokens.length ? (
            // The field's own mint is answered under the list: an empty wallet is not news beside a token found.
            !mint && <p>This wallet hasn't created a token</p>
          ) : !filtered.length ? (
            <p>No tokens match your search.</p>
          ) : (
            <div className="creator-list">
              {filtered.map((t) => (
                <Button
                  key={t.mint}
                  variant="quiet"
                  size="compact"
                  selected={t === selected}
                  ref={
                    t === selected
                      ? (row: HTMLButtonElement | null) => {
                          const list = row?.parentElement;
                          if (!row || !list) return;
                          const bottom = row.offsetTop + row.offsetHeight;
                          if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
                          else if (bottom > list.scrollTop + list.clientHeight)
                            list.scrollTop = bottom - list.clientHeight;
                        }
                      : undefined
                  }
                  onClick={() => onPick(t.mint)}
                >
                  <TokenMark token={t} />
                  <span>
                    <strong>{t.name || shortAddress(t.mint)}</strong>{" "}
                    {t.symbol && cashtag(t.symbol.toUpperCase())}
                    {t === selected && access && (
                      <small role="status">
                        {access === "You can publish" && "✓ "}
                        {access}
                      </small>
                    )}
                  </span>
                  <b>{t.value ?? "—"}</b>
                </Button>
              ))}
            </div>
          )}
          <CoinGeckoLink />
        </div>
        {(!selected || !filtered.includes(selected)) && (
          <>
            <Found lookup={lookup} />
            {access && <span role="status">{access}</span>}
          </>
        )}
        {retryAccess && (
          <Button size="text" className="creator-retry" onClick={retryAccess}>
            Retry
          </Button>
        )}
        <Button
          disabled={!ready || (!!access && access !== "You can publish")}
          type="submit"
          variant="primary"
        >
          Design page
        </Button>
        {invalid && (
          <InPlace because="field">
            Paste one Solana token mint address, or a link that names only that mint.
          </InPlace>
        )}
      </form>
      {after}
    </EntryLayout>
  );
}

function EntryLayout({ mint, pouch, children }: { mint?: string; pouch?: ReactNode; children: ReactNode }) {
  preloadVault(["door", "floor", "beam"], CREATOR_SMALL_ART_TO);
  return (
    <div className="creator-entry">
      <h1 className="screen-title">Design your token’s page</h1>
      <p className="creator-intro">
        Give your community its own Pack page. Holders rip trading card Packs and can sell their Cards for
        your token.
      </p>
      <div className="creator-stage" data-ready="" data-mint={mint} aria-hidden="true">
        {pouch ?? <PackFace price={5000} category="Mixed" />}
      </div>
      <div className="creator-side">{children}</div>
    </div>
  );
}

export function DisconnectedEntry() {
  const { restoring, openConnect } = useWallet();
  return (
    <main className="page token-studio">
      <SiteHeader />
      <EntryLayout>
        <p>Connect the wallet that created your token.</p>
        <Button variant="primary" disabled={restoring} aria-haspopup="dialog" onClick={openConnect}>
          Connect wallet
        </Button>
      </EntryLayout>
    </main>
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
            {lookup.token.symbol && ` ${cashtag(lookup.token.symbol.toUpperCase())}`}
          </span>
          <code>{shortAddress(mint)}</code>
        </>
      ) : lookup.state === "looking" ? (
        <span>Looking up this mint…</span>
      ) : lookup.state === "unknown" ? (
        <span>
          No token found at this address. Check you copied the token’s mint, not a wallet or a pool. You can
          still design its page.
        </span>
      ) : (
        <span>Token details are unavailable right now. You can still design its page.</span>
      )}
    </output>
  );
}

export function TokenMark({ token }: { token: TokenAppearance }) {
  const [failed, setFailed] = useState<string>();
  return token.image && failed !== token.image ? (
    // biome-ignore lint/performance/noImgElement: a token's picture from CoinGecko's hosts or our bounded route, not optimised by Next
    <img src={token.image} alt="" onError={() => setFailed(token.image)} />
  ) : (
    <i aria-hidden="true">
      {Array.from((token.symbol && cashtag(token.symbol).slice(1)) || token.name || "?")[0]?.toUpperCase()}
    </i>
  );
}

function LivePouch({ mint, token }: { mint: string; token?: TokenAppearance }) {
  const catalogue = usePackList(undefined, { live: true });
  const { data: page, isPending } = usePublicPage(mint);
  const { data: identity } = useQuery(mintIdentityRead(mint));
  const pack = catalogue.packs && (page ? pagePacks(catalogue.packs, page.draft) : catalogue.packs)[0];

  const known = identity ?? token;
  const seal = tokenSeal(
    known && { image: identity?.image ?? token?.image, symbol: identity?.symbol ?? token?.symbol },
    page?.draft,
  );
  if (catalogue.saved || !pack || isPending) return null;
  return <PackArt key={mint} pack={pack} accent={page?.draft.color ?? "var(--brass-pale)"} {...seal} />;
}
