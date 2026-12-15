"use client";

import { useEffect, useRef, useState } from "react";
import { tokenFigure } from "@/lib/tokenAmount";
import "./token-amount.css";

/** What an amount shows of its token: the ticker, and its logo when one is known. */
export type AmountToken = { symbol: string; image?: string };

/** SOL where a screen names it itself, such as a network fee. */
export const SOL: AmountToken = { symbol: "SOL", image: "/assets/sol.svg" };

/**
 * A token's round icon, as tall as the capitals beside it. Its ticker is its accessible name, and is written in its
 * place while the token has no logo or the logo cannot load.
 */
export function TokenIcon({ token }: { token: AmountToken }) {
  const { symbol, image } = token;
  const [failed, setFailed] = useState<string>();
  const img = useRef<HTMLImageElement>(null);
  // A logo that failed before the page took over fires no error event.
  useEffect(() => {
    if (image && img.current?.complete && img.current.naturalWidth === 0) setFailed(image);
  }, [image]);
  if (!image || failed === image) return <span className="token-icon-ticker">{symbol}</span>;
  return (
    // biome-ignore lint/performance/noImgElement: a token's logo comes from CoinGecko's hosts, drawn a few pixels wide
    <img ref={img} className="token-icon" src={image} alt={symbol} onError={() => setFailed(image)} />
  );
}

/** An amount of a token: the figure, then the token's icon. The one way a screen shows one. */
export function TokenAmount({
  amount,
  decimals,
  token,
  how,
}: {
  /** In the token's base units. */
  amount: bigint;
  decimals: number;
  /** Undefined while the token is not read: the figure stands alone, and the sentence around it says whose it is. */
  token: AmountToken | undefined;
  how?: Parameters<typeof tokenFigure>[2];
}) {
  return (
    <span className="token-amount">
      {tokenFigure(amount, decimals, how)}
      {token ? (
        <>
          {" "}
          <TokenIcon token={token} />
        </>
      ) : null}
    </span>
  );
}
