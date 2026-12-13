export const PRODUCT_NAME = "Kasor";

/** The home's own line under "Find a token", also the footer's and the installed app's description. */
export const PRODUCT_LINE = "Trading card Packs for token communities.";

/** The home's headline, and the first words of its browser title. */
export const HOME_TITLE = "Find a token";

/** A token page's browser title, in its headline's words ("Packs for BONK"); before the token is read, "a token". */
export const tokenPageTitle = (symbol?: string) => `Packs for ${symbol ?? "a token"} · ${PRODUCT_NAME}`;
