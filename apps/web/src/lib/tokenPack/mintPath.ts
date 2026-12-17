import { isAddress } from "@solana/kit";
import { mintPath } from "../routes";
import type { SplitContext } from "./community";

export { mintPath };

const CHECKOUT_ID = /^[a-f0-9]{32}$/;
/** A checkout's id as the server issues it: anything else in an address is not one. */
export const isCheckoutId = (value: unknown): value is string =>
  typeof value === "string" && CHECKOUT_ID.test(value);
export function mintProblem(query: Record<string, string | string[] | undefined>) {
  const { token, network } = query;
  return typeof token !== "string" ||
    ["mint", "destination", "page", "coin"].some((k) => query[k] !== undefined) ||
    // A checkout rides along, so a reload resumes it.
    (query.session !== undefined && !isCheckoutId(query.session))
    ? "Conflicting token parameters. Open a link with just one mint."
    : (network !== undefined && network !== "solana") || /^0x[0-9a-f]{40}$/i.test(token)
      ? "Unsupported network. Only Solana tokens are supported."
      : !isAddress(token)
        ? "That is not a Solana token address."
        : undefined;
}

export function splitReturn(context: SplitContext, code?: string) {
  return mintPath(context.mint, code, { source: context.source === "button" ? "button" : undefined });
}
