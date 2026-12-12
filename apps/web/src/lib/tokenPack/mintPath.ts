import { isAddress } from "@solana/kit";
import type { SplitContext } from "./community";
export function mintPath(mint: string, pack?: string) {
  const query = new URLSearchParams({ token: mint });
  if (pack) query.set("pack", pack);
  return `/?${query}`;
}
export function mintProblem(query: Record<string, string | string[] | undefined>) {
  const { token, network } = query;
  return typeof token !== "string" ||
    ["mint", "destination", "page", "session", "coin"].some((k) => query[k] !== undefined)
    ? "Conflicting token parameters. Open a link with just one mint."
    : (network !== undefined && network !== "solana") || /^0x[0-9a-f]{40}$/i.test(token)
      ? "Unsupported network. Only Solana tokens are supported."
      : !isAddress(token)
        ? "That is not a Solana token address."
        : undefined;
}

export function splitReturn(context: SplitContext, code?: string) {
  return mintPath(context.mint, code) + (context.source === "button" ? "&source=button" : "");
}
