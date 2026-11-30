// @vitest-environment happy-dom
// Ticket 50 review: each step asks the browser for the next step's art, so Next never shows a step whose object arrives late.
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/chain", () => ({ readLimits: () => new Promise(() => {}) }));
const { GuideStory } = await import("../src/components/GuideProvider");

const preloaded = () =>
  [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="image"]')].map((l) =>
    l.getAttribute("href"),
  );

describe("the next step's art is fetched ahead", () => {
  it.each([
    [3, "/guide/seal-k.webp"],
    [4, "/guide/node.webp"],
    [1, "/guide/seal.webp"],
  ])("on step %i it preloads %s", async (at, art) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<GuideStory purchase={false} startAt={at} onEnd={() => {}} />));
    expect(preloaded()).toContain(art);
    act(() => root.unmount());
    host.remove();
  });
});
