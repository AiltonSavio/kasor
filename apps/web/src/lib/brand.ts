export const PRODUCT_NAME = "Kasor";

/** The home's own line under "Find a token", also the footer's and the installed app's description. */
export const PRODUCT_LINE = "Trading card Packs for token communities.";

/** The home's headline, and the first words of its browser title. */
export const HOME_TITLE = "Find a token";

/** A token's Packs as a link, a heading or a tab names them: "TwoStrangers Packs", by its ticker when it has no name. */
export const tokenPacksName = (token: { name?: string; symbol: string }) =>
  `${token.name || token.symbol} Packs`;

/** A token page's browser title: "Bonk Packs"; before the token is read, "Token Packs". */
export const tokenPageTitle = (token?: { name?: string; symbol: string }) =>
  `${token ? tokenPacksName(token) : "Token Packs"} · ${PRODUCT_NAME}`;
