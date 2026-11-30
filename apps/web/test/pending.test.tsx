import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Check } from "../src/components/Pending";

describe("pending and success marks", () => {
  it("the check is decoration", () => {
    expect(renderToStaticMarkup(<Check />)).toContain('aria-hidden="true"');
  });
});
