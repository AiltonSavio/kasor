import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardImage } from "../src/components/CardImage";

const CARD = "HUVJkViaA5Ak6QGW34GJ4utvawfhYf54vcYBBkNM8C9V";

describe("the slab's loading state belongs to its Card", () => {
  it("shows the image hidden behind the empty slab until it has loaded", () => {
    const html = renderToStaticMarkup(<CardImage card={CARD} url="https://x/a.png" name="A" />);
    expect(html).toContain('<div class="slab-empty" aria-hidden="true"></div>');
    expect(html).toMatch(/<img class="slab" src="https:\/\/x\/a\.png" alt="A"[^>]*opacity:0/);
  });
  it("dims the slab of a Card that is no longer the Player's", () => {
    expect(renderToStaticMarkup(<CardImage card={CARD} url="https://x/a.png" name="A" dim />)).toContain(
      'class="slab dim"',
    );
  });
  it("shows the empty slab, not an image, without a url", () => {
    const html = renderToStaticMarkup(<CardImage card={CARD} name="A" />);
    expect(html).toBe('<div class="slab-empty" role="img" aria-label="A"></div>');
  });
});
