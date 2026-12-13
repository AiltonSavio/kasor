import { isAddress } from "@solana/kit";
import type { SplitContext } from "./community";
export function mintPath(mint: string, pack?: string) {
  const query = new URLSearchParams({ token: mint });
  if (pack) query.set("pack", pack);
  return `/?${query}`;
}
const CHECKOUT_ID = /^[a-f0-9]{32}$/;
export function mintProblem(query: Record<string, string | string[] | undefined>) {
  const { token, network } = query;
  return typeof token !== "string" ||
    ["mint", "destination", "page", "coin"].some((k) => query[k] !== undefined) ||
    // An unpaid checkout this tab opened rides along, so a reload resumes it.
    (query.session !== undefined && !(typeof query.session === "string" && CHECKOUT_ID.test(query.session)))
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
