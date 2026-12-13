/** The pack on screen a rip tears from: the carousel's chosen pack, or a pack page's art. */
export const pressedPack = (): HTMLElement | undefined =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ".pack-lift.selected .pack-float > :first-child, .pack-page-art > :first-child, .community-face > :first-child",
    ),
  ].find((el) => el.getBoundingClientRect().width > 0);
