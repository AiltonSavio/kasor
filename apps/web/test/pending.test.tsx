import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Check, Pending } from "../src/components/Pending";

describe("pending and success marks", () => {
  it("a pending label is its words and three dots that assistive technology does not read", () => {
    const html = renderToStaticMarkup(<Pending>Repaying</Pending>);
    expect(html.startsWith("Repaying<span")).toBe(true);
    expect(html.match(/class="pending-dot"/g)).toHaveLength(3);
    expect(html).toContain('aria-hidden="true"');
  });

  it("the check is decoration", () => {
    expect(renderToStaticMarkup(<Check />)).toContain('aria-hidden="true"');
  });
});
