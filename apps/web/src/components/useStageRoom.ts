import { useLayoutEffect } from "react";

/**
 * Tells a pack's screen where its stage starts and how tall its pinned Rip bar is (`--stage-top`, `--action-h`), so the
 * Pack's art takes the room between them. `shown` names what is drawn: a skeleton and a pack are different elements,
 * so they are measured afresh, never kept from before.
 */
export function useStageRoom(page: HTMLElement | null, shown: string) {
  useLayoutEffect(() => {
    if (!page || shown === "none") return;
    const stage = page.querySelector<HTMLElement>(".pack-stage");
    const bar = page.querySelector<HTMLElement>(".rip-bar");
    if (!stage || !bar) return;
    const measure = () => {
      const top = stage.getBoundingClientRect().top + window.scrollY;
      page.style.setProperty("--stage-top", `${Math.ceil(top)}px`);
      page.style.setProperty("--action-h", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    };
    measure();
    const watcher = new ResizeObserver(measure);
    for (const el of [page, bar, ...page.querySelectorAll<HTMLElement>(".pack-title")]) {
      watcher.observe(el);
    }
    return () => watcher.disconnect();
  }, [page, shown]);
}
