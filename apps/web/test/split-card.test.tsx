// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SplitCard } from "../src/components/SplitCard";
import { packPagesRead } from "../src/lib/data/packPages";
import type { QuestionPrices } from "../src/lib/packSplit/types";
import type { Pack } from "../src/lib/packs";
import { createRoot, type Root } from "./helpers/dataRoot";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pack = { code: "onepiece_50", price: 50 } as Pack;
const prices: QuestionPrices[] = [
  { id: "grade", title: "Grade?", answers: [{ label: "PSA 10", price: "500000", odds: 1 }] },
];
let host: HTMLElement;
let root: Root;
const show = (questions?: QuestionPrices[]) =>
  act(() => root.render(<SplitCard pack={pack} questions={questions} />));

beforeEach(() => {
  host = document.createElement("div");
  root = createRoot(host);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise<Response>(() => {})),
  );
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it("starts the pulls while prices are pending and shows the Pack colour and words without a link", () => {
  show();
  expect(fetch).toHaveBeenCalledWith("/api/packs/onepiece_50?view=pulls", expect.anything());
  expect(host.querySelector(".split-card-title")?.textContent).toBe("Split this pack");
  expect(host.querySelector(".split-card-line")?.textContent?.trim()).toBe("Seats from");
  expect(host.querySelector(".split-card-line .sk")).toBeTruthy();
  expect(host.querySelectorAll(".split-card-slab.sk")).toHaveLength(3);
  expect(host.querySelector(".split-card")?.getAttribute("style")).toContain("--split-accent");
  expect(host.querySelector("a")).toBeNull();
});

it("enables Split as soon as prices arrive while the artwork is still loading", () => {
  show();
  show(prices);
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/packs/onepiece_50/split");
  expect(host.querySelector(".split-card-line")?.textContent).toBe("Seats from $0.50");
  expect(host.querySelector(".split-card-line .sk")).toBeNull();
  expect(host.querySelectorAll(".split-card-slab.sk")).toHaveLength(3);
});

it("can finish the artwork first, then removes the offer if there are no seats", async () => {
  const items = ["a", "b", "c"].map((address) => ({ address, image: `/${address}`, name: address }));
  root.client.setQueryData(packPagesRead(pack.code, "pulls").queryKey, {
    pages: [{ items }],
    pageParams: [undefined],
  });
  vi.stubGlobal(
    "Image",
    class {
      onload?: () => void;
      set src(_src: string) {
        this.onload?.();
      }
    },
  );
  await act(async () => root.render(<SplitCard pack={pack} questions={undefined} />));
  expect(host.querySelectorAll("img")).toHaveLength(3);
  expect(host.querySelector(".split-card-line .sk")).toBeTruthy();
  expect(host.querySelector("a")).toBeNull();
  show([]);
  expect(host.childElementCount).toBe(0);
});

it("skips artwork for a Pack already known to have no seats", () => {
  show([]);
  expect(host.childElementCount).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
});
