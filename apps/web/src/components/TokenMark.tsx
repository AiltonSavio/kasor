import type { ShelfTokens } from "@/lib/yoursShelves";

/** A token's round mark beside its name: its picture, or its first letter while none is known; USDC has its own. */
export function TokenMark({
  token,
  tokens,
  size = 22,
}: {
  token: string | null;
  tokens: ShelfTokens;
  size?: number;
}) {
  const known = token === null ? undefined : tokens[token];
  const style = { width: size, height: size };
  if (known?.image)
    // biome-ignore lint/performance/noImgElement: a token's picture comes from CoinGecko's hosts, not ours.
    return <img className="token-mark" src={known.image} alt="" width={size} height={size} style={style} />;
  return (
    <span
      className="token-mark token-mark-letter"
      style={{ ...style, fontSize: size / 2 }}
      aria-hidden="true"
    >
      {token === null ? "$" : (known?.symbol ?? "?").slice(0, 1)}
    </span>
  );
}
