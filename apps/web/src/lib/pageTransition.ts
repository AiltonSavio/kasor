type Doc = Document & {
  startViewTransition?: (update: () => Promise<void>) => {
    finished: Promise<void>;
    ready: Promise<void>;
    updateCallbackDone: Promise<void>;
  };
};

let waiting: (() => void) | undefined;

export function pathChanged(): void {
  waiting?.();
}

let covers = 0;

export function coverPage(): () => void {
  covers++;
  let covering = true;
  return () => {
    if (covering) covers--;
    covering = false;
  };
}

export function runPageTransition(
  go: () => void,
  opts: { back?: boolean; hero?: { el: HTMLElement; name: string } } = {},
): void {
  const doc = document as Doc;
  if (!doc.startViewTransition || covers > 0) {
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
  // A transition started while another runs skips the old one, whose promises then reject with an AbortError: that is not an
  // error of the page (the dev overlay's "2 Issues" after a rip), so both outcomes end the same way.
  const cleanUp = () => {
    delete root.dataset.vt;
    if (opts.hero) opts.hero.el.style.viewTransitionName = "";
  };
  transition.ready.catch(() => undefined);
  transition.updateCallbackDone.catch(() => undefined);
  transition.finished.then(cleanUp, cleanUp);
}
