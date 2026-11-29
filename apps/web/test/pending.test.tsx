import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Check, Pending } from "../src/components/Pending";

describe("pending and success marks", () => {
  it("a pending label is a small ring that assistive technology does not read, then its words", () => {
    const html = renderToStaticMarkup(<Pending>Repaying</Pending>);
    expect(html.startsWith('<svg class="btn-spinner"')).toBe(true);
    expect(html.endsWith("</svg>Repaying")).toBe(true);
    expect(html).toContain('aria-hidden="true"');
  });

  it("the check is decoration", () => {
    expect(renderToStaticMarkup(<Check />)).toContain('aria-hidden="true"');
  });
});
