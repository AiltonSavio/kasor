// Next scrolls a new page to its top through the page segment's own elements: a page that renders nothing leaves the
// scroll to no one, so opening a Card from Your Cards kept Your Cards' scroll offset and opened on the footer (ticket 155).
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Page from "../src/app/cards/[card]/page";

describe("the Card's route", () => {
  it("draws an element for Next to scroll to, as tall as nothing", () => {
    expect(renderToStaticMarkup(<Page />)).toBe('<div class="route-top" aria-hidden="true"></div>');
  });

  it("puts that element above the Card's screen, so the top it scrolls to is the page's", () => {
    const layout = readFileSync(new URL("../src/app/cards/[card]/layout.tsx", import.meta.url), "utf8");
    expect(layout.indexOf("{children}")).toBeGreaterThan(-1);
    expect(layout.indexOf("{children}")).toBeLessThan(layout.indexOf("<CardScreen"));
  });
});
