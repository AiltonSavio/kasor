/** Whether a click on a link should start a page transition: a plain left click on a link to another page of this site. */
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

/** Going back is the mirror of going forward and takes 0.6x of the time: a link marked as back, or labelled "Back…". */
export const isBackLink = (link: { ariaLabel: string | null; className: string }): boolean =>
  /(^|\s)back-arrow(\s|$)/.test(link.className) || /^back\b/i.test(link.ariaLabel ?? "");
