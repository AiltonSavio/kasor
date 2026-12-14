"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { decorate, groundFor, imageAt, logoColor, paletteFor } from "@/app/token-pack/preview/theme";
import { shortAddress } from "@/lib/accountMenu";
import type { TokenAppearance } from "@/lib/data/appearance";
import { mintFromText } from "@/lib/tokenPack/mintFromText";
import { Button } from "../Button";

import "./creator-entry.css";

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
  onPreview: () => void;
  /** Verify access, or the way to connect a wallet for it: stands above the proof rule. */
  access?: ReactNode;
  /** The wallet's saved pages: under the proof rule. */
  children?: ReactNode;
};

/** The pouch art the entry draws its example on. */
const POUCH = "/packs/pack-75.webp";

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

/** Design your token's page: the pouch the page starts from, the mint, one action, then the proof publishing needs. */
export function CreatorEntryView({
  ready,
  text,
  onText,
  lookup,
  invalid,
  onPreview,
  access,
  children,
}: CreatorEntryProps) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="creator-entry">
      <h1>Design your token’s page</h1>
      <CreatorPouch lookup={lookup} />
      <div className="creator-side">
        <form
          className="mint-line"
          onSubmit={(event) => {
            event.preventDefault();
            onPreview();
          }}
        >
          <label htmlFor="creator-mint">Token mint or link</label>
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
              placeholder="Paste mint address or link"
              onPaste={(event) => {
                const mint = mintFromText(event.clipboardData.getData("text"));
                if (!mint) return;
                event.preventDefault();
                onText(mint);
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
                    .then((copied) => onText(mintFromText(copied) ?? copied.trim()))
                    .catch(() => field.current?.focus())
                }
              >
                Paste
              </Button>
            )}
          </div>
          <Found lookup={lookup} />
          <Button disabled={!ready} type="submit" variant="primary">
            Design page
          </Button>
          {invalid && (
            <p role="alert">Paste one Solana token mint address, or a link that names only that mint.</p>
          )}
        </form>
        <section className="creator-proof">
          {access}
          <p>
            To publish, post a statement naming your wallet in your site’s DNS and project repository. Kasor
            approves your project once. Sign each change with that wallet.
          </p>
        </section>
        {children}
      </div>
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
  const [failed, setFailed] = useState(false);
  return token.image && !failed ? (
    // biome-ignore lint/performance/noImgElement: a token's picture from CoinGecko's image hosts, any size, not optimised by Next
    <img src={token.image} alt="" onError={() => setFailed(true)} />
  ) : (
    <i aria-hidden="true">{Array.from(token.symbol ?? token.name ?? "?")[0]?.toUpperCase()}</i>
  );
}

/** A made-up token, in the studio's teal, for the pouch before a token is found. */
const SAMPLE = { color: "#28b8bf", mark: "/creator/sample-mark.png", title: "Sample" };

/** The pouch on the vault stage, in the colour and mark the studio starts from: the found token's, else the sample's. */
function CreatorPouch({ lookup }: { lookup: MintLookup }) {
  const token = lookup.state === "found" ? lookup.token : undefined;
  const mint = token ? lookup.mint : undefined;
  const image = token?.image;
  const title = token ? token.name || token.symbol || "" : SAMPLE.title;
  const key = `${mint} ${image} ${title}`;
  const [face, setFace] = useState<{ key: string; src?: string }>();
  useEffect(() => {
    let active = true;
    const design = async (): Promise<{ color: string; mark?: string }> => {
      if (!mint) return SAMPLE;
      if (!image) return { color: paletteFor(mint) };
      return { color: logoColor(await imageAt(image)) ?? paletteFor(mint), mark: image };
    };
    const asked = `${mint} ${image} ${title}`;
    design()
      .then(({ color, mark }) =>
        decorate(POUCH, { color, ground: groundFor(color), title, mark, wrapper: "", finish: "Foil" }),
      )
      .then(
        (src) => active && setFace({ key: asked, src }),
        () => active && setFace({ key: asked }),
      );
    return () => {
      active = false;
    };
  }, [mint, image, title]);
  const painted = face?.key === key;
  return (
    <div className="creator-stage" aria-hidden="true" data-ready={painted ? "" : undefined}>
      {/* biome-ignore lint/performance/noImgElement: bundled pouch art or the canvas it is drawn into */}
      <img src={(painted && face.src) || POUCH} alt="" width={600} height={1000} />
    </div>
  );
}
