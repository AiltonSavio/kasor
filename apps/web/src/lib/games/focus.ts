import { gamesPath, mintPath, roomPath } from "../routes";

let leaving: { games: string; token: URL } | undefined;
let returning: string | undefined;

export function leaveForGames(href: string) {
  leaving = { games: href, token: new URL(location.href) };
}

export function gamesBackPath(mint: string, code: string) {
  const token = leaving?.token;
  if (!token || token.origin !== location.origin || token.pathname !== mintPath(mint))
    return mintPath(mint, code);
  return mintPath(mint, code, token.searchParams) + token.hash;
}

export function trackGamesReturn(mint: string) {
  const origin = leaving?.games;
  if (!origin) return;
  return () => {
    if (
      location.pathname === new URL(origin, location.href).pathname ||
      location.pathname === roomPath(mint, "").split("?")[0]
    )
      return;
    leaving = undefined;
    const code = new URLSearchParams(location.search).get("pack");
    returning =
      location.pathname === mintPath(mint) && code && gamesPath(mint, code) === origin ? origin : undefined;
  };
}

export function restoreGamesFocus(link: HTMLAnchorElement) {
  if (!returning || link.getAttribute("href") !== returning) return;
  link.focus();
  if (document.activeElement === link) returning = undefined;
}
