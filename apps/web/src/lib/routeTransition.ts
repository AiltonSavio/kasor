export function isPageLink(
  click: {
    button: number;
    metaKey: boolean;
    ctrlKey: boolean;
    shiftKey: boolean;
    altKey: boolean;
    defaultPrevented: boolean;
  },
  link: { href: string; target: string; download: boolean; origin: string },
  here: { origin: string; pathname: string },
): boolean {
  if (
    click.button !== 0 ||
    click.metaKey ||
    click.ctrlKey ||
    click.shiftKey ||
    click.altKey ||
    click.defaultPrevented
  )
    return false;
  if (link.target && link.target !== "_self") return false;
  if (link.download || link.origin !== here.origin) return false;
  const next = new URL(link.href, here.origin);
  return next.pathname !== here.pathname;
}

export const isBackLink = (link: { ariaLabel: string | null; className: string }): boolean =>
  /(^|\s)back-arrow(\s|$)/.test(link.className) || /^back\b/i.test(link.ariaLabel ?? "");
