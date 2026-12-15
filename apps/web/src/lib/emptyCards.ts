import type { CardOrigin } from "./checkout/session";
import { HOME, tokenPath } from "./routes";
import type { ShelfTokens } from "./yoursShelves";

export type EmptyCardsInvite = {
  heading: string;
  /** `token` is set when the action leads back to the token she last ripped. */
  action: { label: string; href: string; token?: string };
};

/** What Your Cards says to a wallet that holds no Card. `origins` come newest first. */
export function emptyCardsInvite({
  heldBefore,
  origins,
  tokens,
}: {
  /** The Cards she sold or moved out: with any, this is not her first. */
  heldBefore: number;
  origins: readonly CardOrigin[] | undefined;
  tokens: ShelfTokens;
}): EmptyCardsInvite {
  const heading = heldBefore > 0 ? "No Cards in the vault" : "Your first Card goes here";
  const last = origins?.find((o) => o.token !== null)?.token;
  const name = last ? tokens[last]?.name : undefined;
  if (!last || !name) return { heading, action: { label: "Open a Pack", href: HOME } };
  return { heading, action: { label: `Packs for ${name}`, href: tokenPath(last), token: last } };
}
