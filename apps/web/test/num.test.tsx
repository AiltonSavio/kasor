import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Num, rollCells } from "../src/components/Num";

describe("a figure that changes in place", () => {
  it("never rolls on the first render: it is plain tabular text", () => {
    expect(renderToStaticMarkup(<Num value="$60,104.96" />)).toBe('<span class="num">$60,104.96</span>');
    expect(renderToStaticMarkup(<Num value="$1.50" mode="fade" />)).toBe('<span class="num">$1.50</span>');
  });

  it("rolls only the digits that changed, matched from the right", () => {
    const cells = rollCells("$60,104.96", "$60,099.01");
    const changed = cells.filter((c) => c.from !== undefined).map((c) => `${c.from}>${c.to}`);
    expect(changed).toEqual(["1>0", "0>9", "4>9", "9>0", "6>1"]);
    expect(cells.find((c) => c.to === "$")?.from).toBeUndefined();
  });

  it("lets a longer figure grow on the left without rolling the new digit", () => {
    const cells = rollCells("$99.50", "$100.50");
    expect(cells[1]).toEqual({ key: 1, to: "1" });
    expect(cells.filter((c) => c.from !== undefined)).toEqual([
      { key: 2, to: "0", from: "9" },
      { key: 3, to: "0", from: "9" },
    ]);
  });
});
