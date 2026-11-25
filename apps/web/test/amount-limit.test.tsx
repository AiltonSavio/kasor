import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LimitInfo } from "../src/components/LimitInfo";
import { limitReason, tooLittleToBorrow } from "../src/lib/borrow";

describe("the short reason behind the amount's info icon", () => {
  it("is absent when the Card's own limit sets the most", () => {
    expect(limitReason("card")).toBeUndefined();
    expect(renderToStaticMarkup(<LimitInfo binding="card" />)).toBe("");
  });
  it("names the Pool's funds, the Pool's cap or the single-Loan cap, in a few words", () => {
    expect(limitReason("pool")).toBe("Limited by what the Pool can lend now.");
    expect(limitReason("total")).toBe("Limited by the Pool's lending cap right now.");
    expect(limitReason("loan")).toBe("Limited by the largest single Loan.");
  });
  it("shows the reason behind a labelled button, closed until it is pressed", () => {
    const html = renderToStaticMarkup(<LimitInfo binding="pool" />);
    expect(html).toContain('aria-label="More about why this is the most"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Limited by what the Pool can lend now.");
  });
  it("replaces the 'Card too small' sentence when the Pool or the cap is what leaves too little", () => {
    expect(tooLittleToBorrow("card", "$10")).toContain("too small");
    expect(tooLittleToBorrow("pool", "$10")).not.toContain("too small");
    expect(tooLittleToBorrow("pool", "$10")).toContain("Pool");
    expect(tooLittleToBorrow("total", "$10")).toContain("Pool");
  });
});
