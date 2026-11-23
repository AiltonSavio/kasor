/**
 * The name to show: the on-chain name is cut at 32 characters, so when Collector Crypt's full name continues it
 * (ignoring case) the full one is shown; otherwise the on-chain name stays.
 */
export function displayName(onChain: string, full: string | undefined): string {
  if (!full || onChain.length < 32) return onChain;
  return full.toLowerCase().startsWith(onChain.toLowerCase()) ? full : onChain;
}

export type TitleSize = "large" | "medium" | "small";

/** The title steps down with the name's length so a long one does not push the figures below it off the first view. */
export function titleSize(name: string): TitleSize {
  return name.length <= 34 ? "large" : name.length <= 56 ? "medium" : "small";
}
