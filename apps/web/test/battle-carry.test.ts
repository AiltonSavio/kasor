// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { carryOver, faceOffStanding } from "@/components/tokens/battleCarry";

type Moved = { el: Element; frames: Record<string, string | number>[] };
const moved: Moved[] = [];
let still = false;
const at = (x: number, y: number, width: number) =>
  ({ left: x, top: y, width, height: width * 1.6 }) as DOMRect;
/** Boxes are read off `data-box`: happy-dom lays nothing out. */
const boxOf = (el: Element) => {
  const [x, y, width] = (el.getAttribute("data-box") ?? "0,0,0").split(",").map(Number);
  return at(x, y, width);
};
vi.stubGlobal("matchMedia", () => ({ matches: still }));
vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
  return boxOf(this);
});
vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
  return boxOf(this).width;
});
vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(function (this: Range) {
  return boxOf(this.startContainer as Element);
});
Element.prototype.animate = function (frames) {
  moved.push({ el: this, frames: frames as Moved["frames"] });
  return { cancel: () => undefined } as Animation;
};
const page = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  return root;
};
const side = (x: number) =>
  `<div class="face-side"><p class="face-who" data-box="${x},10,60">Ana</p>
   <div class="battle-slab" data-box="${x},40,200"></div><b class="face-value" data-box="${x},400,80">$22</b></div>`;
const faceOff = () => page(`<i class="battle-lights" data-box="0,0,900"></i>${side(100)}${side(500)}`);
const outcome = () =>
  page(`<i class="battle-lights" data-box="0,0,900"></i>
    <div class="battle-card"><div class="battle-slab" data-box="600,60,100"></div></div>
    <div class="battle-card"><div class="battle-slab" data-box="700,60,100"></div></div>
    <div class="battle-pull"><p class="battle-who" data-box="20,200,60">You pulled</p></div>
    <div class="battle-pull"><p class="battle-who" data-box="20,300,60">Ben</p></div>`);
const slabs = () => moved.filter(({ el }) => el.className === "battle-slab");

afterEach(() => {
  moved.length = 0;
  still = false;
});

it("starts each Card where it stood face to face, at the size it had there", () => {
  const from = faceOffStanding(faceOff());
  if (!from) throw new Error("No standing");
  carryOver(outcome(), from, 0);
  const [mine, theirs] = slabs();
  // From 100 wide at x 600 back to 200 wide at x 100: the middles are 450 apart.
  expect(mine.frames[0]).toMatchObject({ translate: "-450px 60px", scale: "2" });
  expect(theirs.frames[0]).toMatchObject({ translate: "-150px 60px", scale: "2" });
  for (const { frames } of slabs()) expect(frames.at(-1)).toMatchObject({ translate: "0px 0px", scale: "1" });
});
it("lifts only the Card that changes hands", () => {
  const from = faceOffStanding(faceOff());
  if (!from) throw new Error("No standing");
  carryOver(outcome(), from, 0);
  expect(slabs().map(({ frames }) => frames.length)).toEqual([3, 2]);
  moved.length = 0;
  carryOver(outcome(), from);
  expect(slabs().map(({ frames }) => frames.length)).toEqual([2, 2]);
});
it("a name is never seen on its way, and a price the outcome does not show is left out", () => {
  const from = faceOffStanding(faceOff());
  if (!from) throw new Error("No standing");
  carryOver(outcome(), from, 1);
  const names = moved.filter(({ el }) => el.className === "battle-who");
  expect(names).toHaveLength(2);
  for (const { frames } of names) expect(frames.map(({ opacity }) => opacity)).toEqual([1, 0, 0, 0, 1]);
});
it("moves nothing for a Player who asked for less motion", () => {
  still = true;
  expect(faceOffStanding(faceOff())).toBeUndefined();
});
