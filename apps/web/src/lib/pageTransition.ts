type Doc = Document & { startViewTransition?: (update: () => Promise<void>) => { finished: Promise<void> } };

let waiting: (() => void) | undefined;

/** The router calls this once the new path is on screen, which ends the wait of a page transition in progress. */
export function pathChanged(): void {
  waiting?.();
}

/**
 * Runs `go` (a navigation) as a View Transition: the old page is captured, `go` runs, and the browser cross-fades to the page
 * that arrives. `hero` is the picture that travels to the next page as the shared element with that name. Where view
 * transitions do not exist, `go` simply runs. The wait for the new path is capped at 1.5 s.
 */
export function runPageTransition(
  go: () => void,
  opts: { back?: boolean; hero?: { el: HTMLElement; name: string } } = {},
): void {
  const doc = document as Doc;
  if (!doc.startViewTransition) {
    go();
    return;
  }
  const root = document.documentElement;
  root.dataset.vt = opts.back ? "back" : "forward";
  if (opts.hero) opts.hero.el.style.viewTransitionName = opts.hero.name;
  const transition = doc.startViewTransition(
    () =>
      new Promise<void>((resolve) => {
        const done = () => {
          waiting = undefined;
          resolve();
        };
        waiting = done;
        setTimeout(done, 1500);
        go();
      }),
  );
  transition.finished.finally(() => {
    delete root.dataset.vt;
    if (opts.hero) opts.hero.el.style.viewTransitionName = "";
  });
}
