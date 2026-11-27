import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DeadlineInfo } from "../src/components/DeadlineInfo";
import { Info } from "../src/components/Info";
import { Tile } from "../src/components/Tile";

describe("the info button", () => {
  it("is a named disclosure button, closed, with its text in the page but hidden", () => {
    const html = renderToStaticMarkup(<Info label="the Deadline">The sentence.</Info>);
    expect(html).toContain('aria-label="More about the Deadline"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/aria-controls="([^"]+)"/);
    const id = /aria-controls="([^"]+)"/.exec(html)?.[1];
    expect(html).toContain(`id="${id}"`);
    expect(html).toMatch(/<span[^>]*hidden[^>]*>The sentence\.<\/span>/);
  });

  it("can take the id a field points aria-describedby at", () => {
    expect(
      renderToStaticMarkup(
        <Info label="x" id="note">
          Text
        </Info>,
      ),
    ).toContain('id="note"');
  });

  it("sits beside a tile's label", () => {
    const html = renderToStaticMarkup(
      <Tile label="Repay by" value="Wed" info={<Info label="the Deadline">Why</Info>} />,
    );
    expect(html).toMatch(/stat-label">Repay by<span class="info"/);
  });
});

describe("what happens at the Deadline", () => {
  it("holds the sale, the buyback price, what is left and the day the Card becomes ours", () => {
    const html = renderToStaticMarkup(
      <DeadlineInfo floor={238_000_000n} owed={180_280_000n} oursOn="Fri 1 Jan" overdue={false} />,
    );
    expect(html).toContain("sold back to Collector Crypt for $238");
    expect(html).toContain("$180.28");
    expect(html).toContain("becomes ours on Fri 1 Jan");
  });
});
