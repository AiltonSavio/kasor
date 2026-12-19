// @vitest-environment happy-dom
import { act, type ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Editor } from "@/app/token-pack/preview/Editor";
import type { Pack } from "@/lib/packs";
import { CREATOR_PAGES } from "@/lib/routes";
import { KASOR_GOLD } from "@/lib/tokenAccent";
import { studioDesign } from "../src/app/dev/creator-fixtures";
import home from "./fixtures/home/packs.json";
import { createRoot } from "./helpers/dataRoot";

vi.mock("@/components/tokens/MintStore", () => ({ StudioPage: () => null }));
const { replace } = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("@/components/WalletContext", () => {
  const wallet = { address: "ben" };
  return { useWallet: () => ({ wallet }) };
});
vi.mock("@/components/rip3d/Rip3D", () => ({ Rip3D: () => null }));
vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

const packs = home.packs.slice(0, 3) as Pack[];
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  window.history.replaceState(null, "");
  replace.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});
const mount = (props: Partial<ComponentProps<typeof Editor>> = {}) =>
  act(async () =>
    root.render(
      <Editor
        key={props.initial?.id}
        packs={packs}
        mint="mint"
        approved
        fixture
        metadata={{ symbol: "BONK" }}
        {...props}
      />,
    ),
  );
const offered = () =>
  [...host.querySelectorAll<HTMLInputElement>(".studio-packs input")].filter((i) => i.checked);

it("offers every Pack until the owner has saved a choice", async () => {
  await mount();
  expect(offered().map((i) => i.dataset.code)).toEqual(packs.map((p) => p.code));
  await mount({ initial: studioDesign });
  expect(offered().map((i) => i.dataset.code)).toEqual(studioDesign.draft.packs);
});

const tab = () => host.querySelector<HTMLElement>(".studio-grid")?.dataset.tab;
const press = (label: string) =>
  act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>(".studio-tabs button")]
      .find((b) => b.textContent === label)
      ?.click(),
  );
const goBack = () =>
  act(async () => {
    window.history.replaceState(null, "");
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });

it("opens on Preview and shows Design or Packs as one history entry that back closes first", async () => {
  const push = vi.spyOn(window.history, "pushState");
  await mount();
  expect([...host.querySelectorAll(".studio-tabs button")].map((b) => b.textContent)).toEqual([
    "Preview",
    "Design",
    "Packs",
  ]);
  expect(tab()).toBe("Preview");
  await press("Design");
  expect(tab()).toBe("Design");
  await press("Packs");
  expect(tab()).toBe("Packs");
  expect(push).toHaveBeenCalledTimes(1);
  await goBack();
  expect(tab()).toBe("Preview");
  await press("Packs");
  const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
  await press("Preview");
  expect(back).toHaveBeenCalledTimes(1);
  await goBack();
  expect(tab()).toBe("Preview");
});

it("leaves for Your communities from the page itself, stepping off an open tab first", async () => {
  await mount();
  const link = () => host.querySelector<HTMLAnchorElement>("a.studio-back");
  expect(link()?.textContent).toBe("Your communities");
  expect(link()?.getAttribute("href")).toBe(CREATOR_PAGES);
  await act(async () => link()?.click());
  expect(replace).toHaveBeenCalledWith(CREATOR_PAGES);
  replace.mockClear();
  await press("Design");
  const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
  await act(async () => link()?.click());
  expect(back).toHaveBeenCalledTimes(1);
  expect(replace).not.toHaveBeenCalled();
  await goBack();
  expect(replace).toHaveBeenCalledWith(CREATOR_PAGES);
});

it("opens on the tab it shows even when the browser kept an old tab entry", async () => {
  window.history.replaceState({ studioTab: "Design" }, "");
  await mount();
  expect(tab()).toBe("Preview");
  expect(window.history.state?.studioTab).toBeUndefined();
});

it("takes a Publish with a bad link to the Links under Design", async () => {
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
  await mount({
    initial: { ...studioDesign, draft: { ...studioDesign.draft, social: "http://bonk.example" } },
  });
  expect(tab()).toBe("Preview");
  await act(async () => host.querySelector<HTMLButtonElement>("button.primary")?.click());
  expect(tab()).toBe("Design");
  expect(scroll.mock.contexts).toContain(host.querySelector('#studio-inputs [role="alert"]'));
});

it("scrolls the page while a Pack is dragged to the edge of a phone screen", async () => {
  const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => undefined);
  await mount({ tab: "Packs" });
  const bar = host.querySelector<HTMLElement>(".creator-tools");
  if (bar) bar.getBoundingClientRect = () => new DOMRect(0, 700, 390, 89);
  const grip = host.querySelector<HTMLButtonElement>(".studio-grip");
  if (!grip) throw Error("no grip");
  grip.setPointerCapture = vi.fn();
  grip.hasPointerCapture = () => true;
  const at = (type: string, y: number) =>
    act(async () => {
      grip.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientY: y }));
    });
  await at("pointerdown", 400);
  await at("pointermove", 690);
  expect(scrollBy).toHaveBeenCalledWith(0, 14);
});

it("names the page by its symbol, or by a short mint when the token has no name", async () => {
  await mount();
  expect(host.querySelector(".studio-heading h1 .studio-phone-only")?.textContent).toBe("BONK page");
  await act(async () =>
    root.render(<Editor packs={packs} mint="fAqFA6dX4WTLRHvgsJw7HCKCpump" approved fixture metadata={{}} />),
  );
  expect(host.querySelector(".studio-heading h1 .studio-phone-only")?.textContent).toBe("fAqF…pump page");
});

it("starts on Kasor's gold and offers no colour that disappears on the dark ground", async () => {
  await mount();
  const swatches = [...host.querySelectorAll<HTMLInputElement>('.studio-colours input[type="radio"]')];
  expect(swatches.map((s) => s.getAttribute("aria-label"))).toEqual([
    `Colour ${KASOR_GOLD}`,
    "Colour #efaad1",
    "Colour #f5eee4",
  ]);
  expect(swatches[0].checked).toBe(true);
});

/** The Packs tab's rows by code, top to bottom, with each grip placed 50px below the last. */
async function packRows() {
  await mount({ tab: "Packs" });
  const grips = [...host.querySelectorAll<HTMLButtonElement>(".studio-grip")];
  grips.forEach((el, i) => {
    el.getBoundingClientRect = () => new DOMRect(0, 50 + i * 50, 44, 44);
    el.setPointerCapture = vi.fn();
    // A touch is captured by the element it lands on from the start.
    el.hasPointerCapture = () => true;
  });
  const touch = (type: string, y: number) =>
    act(async () => {
      grips[0].dispatchEvent(
        new PointerEvent(type, { bubbles: true, button: 0, pointerType: "touch", pointerId: 3, clientY: y }),
      );
    });
  const swipe = async (y: number) => {
    const move = new Event("touchmove", { bubbles: true, cancelable: true });
    grips[0].dispatchEvent(move);
    await touch("pointermove", y);
    return move.defaultPrevented;
  };
  const order = () =>
    [...host.querySelectorAll<HTMLInputElement>(".studio-packs input")].map((i) => i.dataset.code);
  return { touch, swipe, order };
}

it("lets a thumb on a Pack's dots scroll the page without moving the Pack", async () => {
  const { touch, swipe, order } = await packRows();
  await touch("pointerdown", 70);
  expect(await swipe(170)).toBe(false);
  await touch("pointerup", 170);
  expect(order()).toEqual(packs.map((p) => p.code));
});

it("picks a Pack up by touch only after a press and hold, then holds the page still", async () => {
  vi.useFakeTimers();
  try {
    const { touch, swipe, order } = await packRows();
    await touch("pointerdown", 70);
    await act(async () => vi.advanceTimersByTime(400));
    expect(await swipe(120)).toBe(true);
    await touch("pointerup", 120);
    expect(order()).toEqual([packs[1].code, packs[0].code, packs[2].code]);
  } finally {
    vi.useRealTimers();
  }
});
