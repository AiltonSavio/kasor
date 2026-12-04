// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const opened: (string | undefined)[] = [];
vi.mock("../src/components/GuideProvider", () => ({
  useGuide: () => ({
    openGuide: async (story?: string) => {
      opened.push(story);
      return "finished";
    },
  }),
}));

const { GuideLinks } = await import("../src/components/GuideLinks");

afterEach(() => {
  opened.length = 0;
  document.body.innerHTML = "";
});

describe("the Terms page's How it works links", () => {
  it("are the footer's three, each opening its own story", () => {
    const host = document.createElement("div");
    document.body.append(host);
    act(() => createRoot(host).render(<GuideLinks />));
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      "How it works: Borrow",
      "How it works: Predictions",
      "How it works: Pack Split",
    ]);
    for (const b of buttons) act(() => b.click());
    expect(opened).toEqual(["borrow", "predictions", "split"]);
  });
});
