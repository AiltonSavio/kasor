"use client";

import { type ReactNode, useState } from "react";

/**
 * A token's logo from CoinGecko's hosts. It is asked for the way the Pack's seal asks for it, because a plain copy cached
 * first can stop the seal from being painted. Those hosts sometimes answer with a copy the browser may not share, so a
 * refused logo is asked for once more as a plain picture.
 */
export function TokenPicture({
  image,
  className,
  size,
  otherwise = null,
}: {
  image?: string;
  className?: string;
  size?: number;
  /** Shown when there is no picture to show. */
  otherwise?: ReactNode;
}) {
  const [asked, setAsked] = useState({ image, refusals: 0 });
  const refusals = asked.image === image ? asked.refusals : 0;
  if (!image || refusals > 1) return otherwise;
  return (
    // biome-ignore lint/performance/noImgElement: a token's picture from CoinGecko's hosts, not ours.
    <img
      key={`${image} ${refusals}`}
      className={className}
      width={size}
      height={size}
      crossOrigin={refusals ? undefined : "anonymous"}
      src={image}
      alt=""
      onError={() => setAsked({ image, refusals: refusals + 1 })}
    />
  );
}
