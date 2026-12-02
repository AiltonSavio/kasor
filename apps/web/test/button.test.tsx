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

  it("pending keeps the label, adds the ring, ignores taps and says it is busy", () => {
    const html = renderToStaticMarkup(
      <Button variant="primary" pending>
        Rip · $100
      </Button>,
    );
    expect(html).toContain("disabled");
    expect(html).toContain('aria-busy="true"');
    expect(html).toMatch(/<svg class="btn-spinner"[^>]*aria-hidden="true"[\s\S]*<\/svg>Rip · \$100/);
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
