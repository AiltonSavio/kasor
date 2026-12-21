import { gamesPath, mintPath } from "../routes";

let leaving: string | undefined;
let returning: string | undefined;

export function leaveForGames(href: string) {
  leaving = href;
}

export function trackGamesReturn(mint: string) {
  const origin = leaving;
  if (!origin) return;
  return () => {
    if (location.pathname === new URL(origin, location.href).pathname) return;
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
