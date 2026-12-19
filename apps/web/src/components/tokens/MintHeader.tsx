"use client";

import { useState } from "react";
import { shortAddress } from "@/lib/accountMenu";
import { canRetryTokenRead, TokenReadError } from "@/lib/data/tokenPacks";
import { HOME } from "@/lib/routes";
import { type Layout, pageLayout } from "@/lib/tokenPack/community";
import { mintPath } from "@/lib/tokenPack/mintPath";
import type { TokenNames } from "@/lib/tokenPack/token";
import { Button } from "../Button";
import { useBriefly } from "../useBriefly";
import { TokenLinks } from "./CommunityPage";
import { WalletRecovery } from "./ShelfRecovery";
import { ShareToken } from "./TokenPacksView";

export function MintLogo({ image, size = 56 }: { image?: string; size?: number }) {
  // Match the seal request first. A plain image cached first can block canvas access in Chromium.
  const [mode, setMode] = useState<"anonymous" | "plain" | "failed">("anonymous");
  if (!image || mode === "failed")
    return (
      <svg className="tk-logo" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
        <path fill="#e5c783" d="M32 12L48 32 32 52 16 32Z" />
      </svg>
    );
  return (
    // biome-ignore lint/performance/noImgElement: CoinGecko token icon
    <img
      key={mode}
      className="tk-logo"
      width={size}
      height={size}
      crossOrigin={mode === "anonymous" ? "anonymous" : undefined}
      src={image}
      alt=""
      onError={() => setMode(mode === "anonymous" ? "plain" : "failed")}
    />
  );
}

export function MintHeader({
  token,
  social,
  layout,
}: {
  token: TokenNames;
  social?: string;
  layout?: Layout;
}) {
  const named = pageLayout(layout) !== "Default" && token.name && token.symbol;
  const { mint, name, symbol, image } = token;
  const [copied, setCopied] = useBriefly();
  return (
    <section className="tk-token" aria-label="Token">
      <div className="tk-token-head">
        <MintLogo key={image} image={image} />
        <div>
          <h1 className="tk-name">
            <bdi>{named ? name : symbol}</bdi>
            <span className="visually-hidden"> Packs</span>
            {social && <TokenLinks social={social} />}
          </h1>
          <p className="tk-meta">
            {name !== symbol && (
              <>
                <bdi>{named ? symbol : name}</bdi>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="mint-chain" role="img" aria-label="Solana" />
          </p>
        </div>
      </div>
      <div className="mint-side">
        <Button
          size="text"
          variant="quiet"
          className="mint-address"
          aria-label={copied ? "Address copied" : `Copy address ${mint}`}
          title={mint}
          aria-live="polite"
          onClick={() =>
            void navigator.clipboard.writeText(mint).then(
              () => setCopied(true),
              () => {},
            )
          }
          onBlur={() => setCopied(false)}
        >
          <code>{copied ? "Address copied" : mint}</code>
          <svg
            data-icon={copied ? "copied" : "copy"}
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <path
              d={copied ? "m4 12 5 5L20 6" : "M9 9h11v11H9zM5 15H4V4h11v1"}
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </Button>
        <ShareToken url={window.location.origin + mintPath(mint)} />
      </div>
    </section>
  );
}

/** An address that names no Solana token: the same screen as an unknown token, with no token header to show. */
export function NotAMint({ reason }: { reason: string }) {
  return <TokenUnavailable error={new TokenReadError(400, "INVALID_MINT", reason)} />;
}

/**
 * A token Kasor opens no Packs for (no price, unknown, unreadable): its header stays as on a working page, with the
 * reason and Find another token under it. Words that are no address (`mint` left out) get no header.
 */
export function TokenUnavailable({
  mint,
  error,
  checking = false,
  onRetry,
}: {
  mint?: string;
  error: unknown;
  checking?: boolean;
  onRetry?: () => void;
}) {
  const refusal = error instanceof TokenReadError ? error : undefined;
  const unknown = refusal?.code === "UNKNOWN_TOKEN" || refusal?.code === "INVALID_MINT";
  const name = mint && (unknown ? "Unknown token" : shortAddress(mint));
  const token = refusal?.token ?? (mint && name ? { mint, name, symbol: name } : undefined);
  return (
    <>
      {token && <MintHeader token={token} />}
      <WalletRecovery />
      <section className="mint-unavailable" data-reason={unknown ? "unknown" : "unpriced"} aria-live="polite">
        <span className="mint-unavailable-mark">
          {unknown ? (
            <svg className="mint-unavailable-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="1.6" />
              <path
                d="M7.5 10.5h6M15.5 15.5 20 20"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg className="mint-unavailable-icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M2 12h5l2.5-5 4 10 2.5-5H22"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
        </span>
        <h2>
          {unknown
            ? "Token not found"
            : refusal?.code === "NO_PRICE"
              ? "No price available"
              : "Can't read this token"}
        </h2>
        <p>
          {error instanceof TokenReadError ? error.message : "This token can't be read right now. Try again."}
        </p>
        <Button variant="primary" href={HOME}>
          Find another token
        </Button>
        {onRetry && canRetryTokenRead(error) && (
          <Button variant="quiet" size="text" pending={checking} onClick={onRetry}>
            Try again
          </Button>
        )}
      </section>
    </>
  );
}
