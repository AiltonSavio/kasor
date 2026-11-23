import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BigNumber } from "../src/components/BigNumber";
import { Pill } from "../src/components/Pill";
import { Segmented } from "../src/components/Segmented";
import { Tile } from "../src/components/Tile";

describe("the pieces of direction C", () => {
  it("a tile is a small label over a large value, with an optional chip", () => {
    const html = renderToStaticMarkup(<Tile label="Size" value="$500" chip="2d 4h" />);
    expect(html).toContain('class="stat-tile"');
    expect(html).toContain("Size");
    expect(html).toContain("$500");
    expect(html).toContain("2d 4h");
  });
  it("a tile can span the row", () => {
    expect(renderToStaticMarkup(<Tile label="Owed" value="$1" wide />)).toContain("stat-tile wide");
  });
  it("a pill carries its tone as a class, and the tone is never the only signal: the words are inside", () => {
    expect(renderToStaticMarkup(<Pill tone="profit">Long 5x</Pill>)).toContain("pill-tag tone-profit");
    expect(renderToStaticMarkup(<Pill tone="loss">Short 5x</Pill>)).toContain("tone-loss");
    expect(renderToStaticMarkup(<Pill>Kept</Pill>)).toContain("tone-neutral");
    expect(renderToStaticMarkup(<Pill tone="loss">Short 5x</Pill>)).toContain("Short 5x");
  });
  it("a big number has a small label over a large figure in the state's tone", () => {
    const html = renderToStaticMarkup(<BigNumber label="Profit" value="+$8.40" tone="profit" />);
    expect(html).toContain("big-number tone-profit");
    expect(html).toContain("Profit");
    expect(html).toContain("+$8.40");
  });
  it("a segmented control marks the chosen option and disables the ones that cannot be chosen", () => {
    const html = renderToStaticMarkup(
      <Segmented
        label="Market kind"
        value="perps"
        onChange={() => undefined}
        options={[
          { value: "perps", label: "Perps" },
          { value: "predictions", label: "Predictions", disabled: true, note: "Soon" },
        ]}
      />,
    );
    expect(html).toContain('role="group"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Perps/);
    expect(html).toMatch(/aria-pressed="false"[^>]*disabled[^>]*>Predictions/);
    expect(html).toContain("Soon");
  });
});
