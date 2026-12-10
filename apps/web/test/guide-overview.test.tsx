// @vitest-environment happy-dom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GuideEnd } from "../src/lib/guideState";
import type { Hidden } from "../src/lib/hidden";
import { createRoot, type Root } from "./helpers/dataRoot";

let hidden: Hidden[] = [];
vi.mock("../src/components/useHidden", () => ({ useHidden: () => hidden }));
vi.mock("next/navigation", () => ({ usePathname: () => "/" }));
vi.mock("../src/lib/chain", () => ({ readLimits: () => new Promise(() => {}) }));

const { guideChoices } = await import("../src/lib/guideChoices");
const { GuideProvider, useGuide } = await import("../src/components/GuideProvider");

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  localStorage.clear();
  hidden = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the stories How it works offers", () => {
  it("on devnet: Rip, Pack Split, Borrow, Rip again and Predictions, in that order, each with its first figure's words", () => {
    expect(guideChoices().map(({ story, title, line }) => ({ story, title, line }))).toEqual([
      { story: "rip", title: "Rip a pack, get a graded Card", line: "$50 pack → 1 graded Card" },
      { story: "split", title: "Split a pack with others", line: "$25 pack → 4 seats" },
      { story: "borrow", title: "Borrow against a Card", line: "Trade, bet or rip again with it" },
      { story: "rip-again", title: "Rip again with a Card", line: "Your Card pays for a $25 pack" },
      { story: "predictions", title: "Bet on predictions", line: "Yes pays $1 · No pays $0" },
    ]);
  });

  it("where prediction markets are hidden (mainnet), no Predictions story and Borrow says trade or rip again", () => {
    const choices = guideChoices(["predictions"]);
    expect(choices.map((c) => c.story)).toEqual(["rip", "split", "borrow", "rip-again"]);
    expect(choices.find((c) => c.story === "borrow")?.line).toBe("Trade or rip again with it");
  });

  it("where no kind of trade is left (Canada and the UK on mainnet), Borrow stays, as the Card still offers Rip again", () => {
    const choices = guideChoices(["predictions", "perps"]);
    expect(choices.map((c) => c.story)).toEqual(["rip", "split", "borrow", "rip-again"]);
    expect(choices.find((c) => c.story === "borrow")?.line).toBe("Rip again with it");
    expect(guideChoices(["perps"]).find((c) => c.story === "borrow")?.line).toBe("Bet or rip again with it");
  });
});

const body = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";
const button = (name: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>("dialog button")].find((b) =>
    [b.textContent, b.querySelector(".guide-choice-title")?.textContent, b.getAttribute("aria-label")]
      .map((t) => t?.replace(/\s+/g, " ").trim())
      .includes(name),
  );
const click = async (name: string) => {
  const b = button(name);
  expect(b, name).toBeDefined();
  await act(async () => b?.click());
  await settle();
};
/** The overview and the story are each loaded when first shown. */
const settle = async () => {
  for (let i = 0; i < 3; i++)
    await act(async () => {
      await vi.dynamicImportSettled();
      await new Promise((r) => setTimeout(r, 0));
    });
};

let opened: Promise<GuideEnd> | undefined;
function Opener({ story }: { story?: "split" }) {
  const { openGuide } = useGuide();
  return (
    <button type="button" id="open" onClick={() => (opened = openGuide(story))}>
      open
    </button>
  );
}

const open = async (story?: "split") => {
  await act(async () =>
    root.render(
      <GuideProvider>
        <Opener story={story} />
      </GuideProvider>,
    ),
  );
  await act(async () => host.querySelector<HTMLButtonElement>("#open")?.click());
  await settle();
};

describe("How it works opens on one overview (F2b)", () => {
  it("lists every story the Player can see; picking one opens it, and All guides comes back", async () => {
    await open();
    expect(body()).toContain("How Kasor works");
    expect(body()).toContain("Pick one to see how it works");
    expect(body()).toContain("Bet on predictions");

    await click("Split a pack with others");
    expect(body()).toContain("Split a pack, one Card");
    expect(body()).not.toContain("How Kasor works");

    await click("All guides");
    expect(body()).toContain("How Kasor works");
    expect(body()).not.toContain("Split a pack, one Card");
  });

  it("drawn where prediction markets are hidden, offers no Predictions story", async () => {
    hidden = ["predictions"];
    await open();
    expect(body()).toContain("Borrow against a Card");
    expect(body()).not.toMatch(/predictions|bet/i);
  });

  it("closing it ends the guide without marking any story seen", async () => {
    await open();
    await click("Close");
    expect(document.body.querySelector("dialog")).toBeNull();
    await expect(opened).resolves.toBe("skipped");
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it("a story read from it is marked seen when it is closed", async () => {
    await open();
    await click("Split a pack with others");
    await click("Close");
    expect(localStorage.getItem("kasor:guide-seen:split")).toBe("1");
    expect(localStorage.getItem("kasor:guide-seen")).toBeNull();
  });

  it("a story opened by name still opens on its own, with All guides to see the rest", async () => {
    await open("split");
    expect(body()).toContain("Split a pack, one Card");
    await click("All guides");
    expect(body()).toContain("How Kasor works");
  });
});
