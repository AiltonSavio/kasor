import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button, buttonClass } from "../src/components/Button";

describe("the Button", () => {
  it("is a secondary button of default size unless told otherwise", () => {
    expect(renderToStaticMarkup(<Button>Copy address</Button>)).toBe(
      '<button type="button" class="btn secondary">Copy address</button>',
    );
  });

  it("takes a variant, a size and the screen's own layout class", () => {
    expect(
      renderToStaticMarkup(
        <Button variant="primary" size="small" className="rip">
          Rip
        </Button>,
      ),
    ).toContain('class="btn primary small rip"');
    expect(buttonClass({ variant: "destructive" })).toBe("btn destructive");
  });

  it("marks a chosen chip", () => {
    const html = renderToStaticMarkup(
      <Button size="chip" selected>
        All
      </Button>,
    );
    expect(html).toContain('class="btn secondary chip on"');
    expect(html).toContain('aria-pressed="true"');
  });

  it("busy draws the ring right before the label as one centred group, ignores taps and says it is busy (ticket 255)", () => {
    const html = renderToStaticMarkup(
      <Button variant="primary" pending>
        Rip · $100
      </Button>,
    );
    expect(html).toContain("disabled");
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(
      /<span class="btn-busy"><svg class="btn-ring"[^>]*aria-hidden="true"[\s\S]*<\/svg>Rip · \$100<\/span>/,
    );
  });

  it("busy shows the action's own words when given them", () => {
    const html = renderToStaticMarkup(
      <Button pending pendingLabel="Saving">
        Edit
      </Button>,
    );
    expect(html).toMatch(/<\/svg>Saving<\/span>/);
    expect(html).not.toContain("Edit");
    expect(renderToStaticMarkup(<Button pendingLabel="Saving">Edit</Button>)).toBe(
      '<button type="button" class="btn secondary">Edit</button>',
    );
  });

  it("a right-hand amount stands at the far side at rest and is left out while busy", () => {
    expect(
      renderToStaticMarkup(
        <Button variant="primary" detail="about $25.11">
          Sell for 9,078
        </Button>,
      ),
    ).toBe(
      '<button type="button" class="btn primary with-detail"><span class="btn-label">Sell for 9,078</span><span class="btn-detail">about $25.11</span></button>',
    );
    const busy = renderToStaticMarkup(
      <Button variant="primary" detail="about $25.11" pending pendingLabel="Selling your Card">
        Sell for 9,078
      </Button>,
    );
    expect(busy).not.toContain("about $25.11");
    expect(busy).not.toContain("btn-detail");
    expect(busy).toContain("Selling your Card");
  });

  it("a busy button is announced: its words go to the page's status line", () => {
    const html = renderToStaticMarkup(
      <Button pending pendingLabel="Saving">
        Edit
      </Button>,
    );
    expect(html).toContain('data-busy-said=""');
  });

  it("the main action of a screen takes the light sweep; no other variant does (ticket 101)", () => {
    expect(
      renderToStaticMarkup(
        <Button variant="primary" className="rip" sweep>
          Rip · $25
        </Button>,
      ),
    ).toContain('class="btn primary rip sweep"');
    // @ts-expect-error only a primary button takes the sweep
    buttonClass({ variant: "secondary", sweep: true });
    expect(buttonClass({ variant: "primary" })).toBe("btn primary");
  });

  it("with an href, is a link that looks the same", () => {
    expect(
      renderToStaticMarkup(
        <Button href="/cards" variant="primary">
          Your Cards
        </Button>,
      ),
    ).toBe('<a class="btn primary" href="/cards">Your Cards</a>');
  });
});
