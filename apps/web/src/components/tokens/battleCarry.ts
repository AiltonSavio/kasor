/**
 * Where each side's Card, name and price stand on the face-off. The Cards move from there to their places in the outcome.
 * A name and a price fade out where they stood and in again where they belong, so no words cross the Cards.
 */
type Place = { x: number; y: number; size: number; tilt: string };
export type Standing = { sides: Record<Part, Place | undefined>[]; top: number; height: number };
const parts = ["card", "who", "value"] as const;
type Part = (typeof parts)[number];

const MOVE_MS = 900;
const WORDS_MS = 1450;
const EASE = "cubic-bezier(0.6, 0, 0.15, 1)";

/** What is drawn, not its box: a name in the middle of a wide line starts from the middle. */
function drawn(el: Element) {
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}
function placeOf(part: Part, el: HTMLElement | null | undefined): Place | undefined {
  if (!el) return;
  const { left, top, width, height } = part === "card" ? el.getBoundingClientRect() : drawn(el);
  if (!width) return;
  const style = getComputedStyle(el);
  return {
    x: left + width / 2,
    y: top + height / 2,
    size: part === "card" ? el.offsetWidth : Number.parseFloat(style.fontSize),
    tilt: style.rotate,
  };
}
const find = (root: Element | undefined, selector: string) => root?.querySelector<HTMLElement>(selector);

export function faceOffStanding(root: HTMLElement): Standing | undefined {
  const lights = find(root, ".battle-lights")?.getBoundingClientRect();
  if (!lights || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const sides = [...root.querySelectorAll(".face-side")].map((side) => ({
    card: placeOf("card", find(side, ".battle-slab")),
    who: placeOf("who", find(side, ".face-who")),
    value: placeOf("value", find(side, ".face-value")),
  }));
  return { sides, top: lights.top, height: lights.height };
}

/** Leads from the face-off to the outcome. `taken` is the side whose Card changes hands. */
export function carryOver(root: HTMLElement, from: Standing, taken?: 0 | 1) {
  const cards = root.querySelectorAll(".battle-card");
  const pulls = root.querySelectorAll(".battle-pull");
  const running: Animation[] = [];
  const lights = find(root, ".battle-lights");
  if (lights) {
    const { top, height } = lights.getBoundingClientRect();
    running.push(
      lights.animate(
        [
          { marginTop: `${from.top - top}px`, marginBottom: `${top + height - from.top - from.height}px` },
          { marginTop: "0px", marginBottom: "0px" },
        ],
        { duration: MOVE_MS, easing: EASE },
      ),
    );
  }
  const moves = from.sides.flatMap((side, i) => {
    const now = {
      card: find(cards[i], ".battle-slab"),
      who: find(pulls[i], ".battle-who"),
      value: find(pulls[i], ".battle-value"),
    };
    return parts.flatMap((part) => {
      const el = now[part];
      const was = side[part];
      const is = placeOf(part, el);
      if (!el || !was || !is) return [];
      const box = el.getBoundingClientRect();
      return [{ el, part, was, is, box, lifted: part === "card" && i === taken }];
    });
  });
  for (const { el, part, was, is, box, lifted } of moves) {
    const x = was.x - is.x;
    const y = was.y - is.y;
    const scale = was.size / is.size;
    const origin = part === "card" ? "50% 50%" : `${is.x - box.left}px ${is.y - box.top}px`;
    const start = {
      translate: `${x}px ${y}px`,
      scale: `${scale}`,
      rotate: was.tilt,
      transformOrigin: origin,
    };
    const end = { translate: "0px 0px", scale: "1", rotate: is.tilt, transformOrigin: origin };
    if (part !== "card") {
      const away = { ...start, opacity: 0, offset: 0.18 };
      const back = { ...end, opacity: 0 };
      const words = [{ ...start, opacity: 1 }, away, { ...back, offset: 0.18 }, { ...back, offset: 0.68 }];
      running.push(el.animate([...words, { ...end, opacity: 1 }], { duration: WORDS_MS }));
      continue;
    }
    // The Card that changes hands is picked up on its way.
    const middle = { translate: `${x * 0.5}px ${y * 0.5 - 26}px`, scale: `${((scale + 1) / 2) * 1.07}` };
    running.push(
      el.animate(lifted ? [start, middle, end] : [start, end], {
        duration: lifted ? MOVE_MS + 150 : MOVE_MS,
        delay: lifted ? 220 : 60,
        easing: EASE,
        fill: "backwards",
      }),
    );
  }
  return () => {
    for (const animation of running) animation.cancel();
  };
}
