// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PackCarousel } from "../src/components/PackCarousel";
import type { Pack } from "../src/lib/packs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const css = readFileSync(join(import.meta.dirname, "../src/app/globals.css"), "utf8");

const pack = (code: string, name: string, price: number) =>
  ({ code, name, price, category: { label: "Pokémon", chip: "pokemon" } }) as unknown as Pack;
const packs = [pack("pokemon_25", "Pokémon Meadow", 25), pack("pokemon_50", "Pokémon Sea Arch", 50)];

function parse(html: string) {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host;
}

function carousel(index: number) {
  return parse(
    renderToStaticMarkup(
      <PackCarousel
        packs={packs}
        index={index}
        onIndex={() => undefined}
        onOpen={() => undefined}
        leaving={false}
      />,
    ),
  );
}

describe("the carousel's label", () => {
  it("says how to choose a pack and that Enter opens the chosen one", () => {
    const label = carousel(0).querySelector("[role=slider]")?.getAttribute("aria-label");
    expect(label).toBe(
      "Choose a pack. Use the left and right arrow keys, or swipe. Press Enter to open the pack.",
    );
  });
});

describe("the cue on the middle pack", () => {
  it("says what a tap does, once, and belongs to the chosen pack so a tap on it opens that pack", () => {
    const cues = carousel(1).querySelectorAll(".pack-cue");
    expect(cues).toHaveLength(1);
    expect(cues[0]?.textContent).toBe("See what's inside");
    expect(cues[0]?.getAttribute("data-pack")).toBe("1");
  });

  it("is no control of its own: it sits inside the swipe area and screen readers hear the label instead", () => {
    const cue = carousel(0).querySelector(".pack-cue");
    expect(cue?.closest(".carousel-viewport")).not.toBeNull();
    expect(cue?.tagName).toBe("SPAN");
    expect(cue?.getAttribute("aria-hidden")).toBe("true");
    expect(cue?.querySelector("a, button, [tabindex]")).toBeNull();
  });

  it("keeps the grab cursor, never the hand", () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) =>
      /\.pack-cue|\.carousel-item/.test(m[1] ?? ""),
    );
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) expect(rule[2]).not.toMatch(/cursor:/);
  });
});

it("the token shelf draws its Pack info still", () => {
  const shelf = readFileSync(
    join(import.meta.dirname, "../src/components/tokens/layouts/Default.tsx"),
    "utf8",
  );
  expect(shelf).toContain('className="tk-pack pack-info still"');
  expect(css).toMatch(/\.pack-info\.still\s*\{\s*animation:\s*none;/);
});

it("the tap area covers the whole Pack title", () => {
  expect(css).toMatch(/\.pack-title-link::after \{[^}]*inset: 0;/);
  expect(css).toMatch(/\.pack-info \.pack-title \{[^}]*position: relative;/);
});

it.each([
  { gesture: "vertical pan", x: 120, y: 120, expected: [] },
  { gesture: "canceled swipe", x: 10, y: 220, expected: [[1], [0]] },
])("$gesture leaves the original Pack selected and never opens it", ({ x, y, expected }) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const select = vi.fn();
  const open = vi.fn();
  act(() =>
    root.render(<PackCarousel packs={packs} index={0} onIndex={select} onOpen={open} leaving={false} />),
  );
  const slider = host.querySelector<HTMLElement>("[role=slider]");
  if (!slider) throw new Error("Missing carousel");
  slider.setPointerCapture = vi.fn();
  for (const [type, clientX, clientY] of [
    ["pointerdown", 150, 220],
    ["pointermove", x, y],
    ["pointercancel", 120, 120],
  ] as const) {
    act(() => {
      slider.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: "touch", pointerId: 1, clientX, clientY }),
      );
    });
  }
  act(() => root.unmount());
  host.remove();
  expect(select.mock.calls).toEqual(expected);
  expect(open).not.toHaveBeenCalled();
});
